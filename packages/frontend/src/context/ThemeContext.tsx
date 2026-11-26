import React, { createContext, useContext, useEffect, useState } from 'react';

export type ThemeId = 'dark' | 'light' | 'classic' | 'oled';
export type LayoutId = 'bento' | 'asymmetric' | 'split';
export type AccentPresetId = 'emerald' | 'amber' | 'cyan' | 'custom';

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

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-layout', layout);
  }, [layout]);

  useEffect(() => {
    const root = document.documentElement;
    const presetObj = ACCENT_PRESETS.find((p) => p.id === accentPreset) || ACCENT_PRESETS[0];
    const activeAccent = accentPreset === 'custom' && customColors.accent ? customColors.accent : presetObj.accentHex;
    const activeHover = accentPreset === 'custom' ? activeAccent : presetObj.hoverHex;
    const activeSoft = accentPreset === 'custom' ? hexToRgba(activeAccent, 0.14) : presetObj.softRgba;

    root.style.setProperty('--accent', activeAccent);
    root.style.setProperty('--accent-hover', activeHover);
    root.style.setProperty('--accent-soft', activeSoft);

    if (accentPreset === 'custom' && customColors.background) {
      root.style.setProperty('--bg-app', customColors.background);
    } else {
      root.style.removeProperty('--bg-app');
    }

    if (accentPreset === 'custom' && customColors.surface) {
      root.style.setProperty('--bg-card', customColors.surface);
    } else {
      root.style.removeProperty('--bg-card');
    }
  }, [accentPreset, customColors, theme]);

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
