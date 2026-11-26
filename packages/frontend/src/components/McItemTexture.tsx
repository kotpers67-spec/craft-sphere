import React from 'react';
import { getItemColor } from '../data/mcItemsAndEffects';

function getMaterialPalette(id: string): { main: string; hi: string; dark: string } {
  const s = id.toLowerCase();
  if (s.includes('netherite')) return { main: '#574d59', hi: '#8b7e91', dark: '#342d36' };
  if (s.includes('diamond')) return { main: '#38bdf8', hi: '#bae6fd', dark: '#0284c7' };
  if (s.includes('emerald')) return { main: '#10b981', hi: '#6ee7b7', dark: '#047857' };
  if (s.includes('gold')) return { main: '#facc15', hi: '#fef08a', dark: '#ca8a04' };
  if (s.includes('iron') || s.includes('chainmail')) return { main: '#cbd5e1', hi: '#f8fafc', dark: '#64748b' };
  if (s.includes('copper')) return { main: '#ea580c', hi: '#fdba74', dark: '#9a3412' };
  if (s.includes('stone') || s.includes('cobble')) return { main: '#78716c', hi: '#a8a29e', dark: '#44403c' };
  if (s.includes('leather') || s.includes('wood') || s.includes('oak') || s.includes('stick')) {
    return { main: '#a16207', hi: '#ca8a04', dark: '#713f12' };
  }
  const col = getItemColor(id);
  return { main: col, hi: '#ffffff', dark: '#1e293b' };
}

export const McItemTexture: React.FC<{ id: string }> = ({ id }) => {
  const s = id.toLowerCase().replace(/^minecraft:/, '');
  const pal = getMaterialPalette(s);

  if (s.includes('sword')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="11" y="1" width="4" height="4" fill={pal.main} />
        <rect x="9" y="3" width="4" height="4" fill={pal.main} />
        <rect x="7" y="5" width="4" height="4" fill={pal.main} />
        <rect x="5" y="7" width="4" height="4" fill={pal.main} />
        <rect x="12" y="2" width="2" height="2" fill={pal.hi} />
        <rect x="8" y="6" width="2" height="2" fill={pal.hi} />
        <rect x="3" y="8" width="2" height="2" fill="#facc15" />
        <rect x="6" y="11" width="2" height="2" fill="#facc15" />
        <rect x="4" y="10" width="2" height="2" fill="#78350f" />
        <rect x="2" y="12" width="2" height="2" fill="#92400e" />
        <rect x="1" y="13" width="2" height="2" fill="#facc15" />
      </svg>
    );
  }
  if (s.includes('pickaxe')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="4" y="1" width="7" height="2" fill={pal.main} />
        <rect x="9" y="3" width="4" height="2" fill={pal.main} />
        <rect x="12" y="4" width="2" height="6" fill={pal.main} />
        <rect x="5" y="2" width="5" height="1" fill={pal.hi} />
        <rect x="9" y="5" width="2" height="2" fill="#92400e" />
        <rect x="7" y="7" width="2" height="2" fill="#78350f" />
        <rect x="5" y="9" width="2" height="2" fill="#92400e" />
        <rect x="3" y="11" width="2" height="2" fill="#78350f" />
        <rect x="1" y="13" width="2" height="2" fill="#92400e" />
      </svg>
    );
  }
  if (s.includes('_axe') || s === 'axe') {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="7" y="2" width="5" height="2" fill={pal.main} />
        <rect x="6" y="4" width="7" height="3" fill={pal.main} />
        <rect x="9" y="7" width="3" height="2" fill={pal.dark} />
        <rect x="7" y="3" width="4" height="2" fill={pal.hi} />
        <rect x="7" y="7" width="2" height="2" fill="#92400e" />
        <rect x="5" y="9" width="2" height="2" fill="#78350f" />
        <rect x="3" y="11" width="2" height="2" fill="#92400e" />
        <rect x="1" y="13" width="2" height="2" fill="#78350f" />
      </svg>
    );
  }
  if (s.includes('shovel')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="10" y="1" width="4" height="4" fill={pal.main} />
        <rect x="9" y="2" width="3" height="4" fill={pal.main} />
        <rect x="11" y="2" width="2" height="2" fill={pal.hi} />
        <rect x="8" y="6" width="2" height="2" fill="#92400e" />
        <rect x="6" y="8" width="2" height="2" fill="#78350f" />
        <rect x="4" y="10" width="2" height="2" fill="#92400e" />
        <rect x="2" y="12" width="2" height="2" fill="#78350f" />
      </svg>
    );
  }
  if (s.includes('hoe')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="5" y="2" width="7" height="2" fill={pal.main} />
        <rect x="10" y="4" width="2" height="2" fill={pal.dark} />
        <rect x="6" y="2" width="5" height="1" fill={pal.hi} />
        <rect x="9" y="5" width="2" height="2" fill="#92400e" />
        <rect x="7" y="7" width="2" height="2" fill="#78350f" />
        <rect x="5" y="9" width="2" height="2" fill="#92400e" />
        <rect x="3" y="11" width="2" height="2" fill="#78350f" />
        <rect x="1" y="13" width="2" height="2" fill="#92400e" />
      </svg>
    );
  }
  if (s.includes('helmet')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="3" y="3" width="10" height="8" fill={pal.main} />
        <rect x="4" y="2" width="8" height="2" fill={pal.hi} />
        <rect x="3" y="8" width="3" height="4" fill={pal.dark} />
        <rect x="10" y="8" width="3" height="4" fill={pal.dark} />
        <rect x="6" y="8" width="4" height="3" fill="#0f172a" />
      </svg>
    );
  }
  if (s.includes('chestplate')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="2" y="3" width="12" height="5" fill={pal.main} />
        <rect x="4" y="5" width="8" height="9" fill={pal.dark} />
        <rect x="6" y="3" width="4" height="2" fill="#171717" />
        <rect x="5" y="6" width="6" height="2" fill={pal.hi} />
      </svg>
    );
  }
  if (s.includes('leggings')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="3" y="2" width="10" height="4" fill={pal.main} />
        <rect x="3" y="6" width="4" height="8" fill={pal.dark} />
        <rect x="9" y="6" width="4" height="8" fill={pal.dark} />
        <rect x="4" y="3" width="8" height="2" fill={pal.hi} />
      </svg>
    );
  }
  if (s.includes('boots')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="2" y="6" width="5" height="7" fill={pal.main} />
        <rect x="9" y="6" width="5" height="7" fill={pal.main} />
        <rect x="1" y="10" width="6" height="3" fill={pal.dark} />
        <rect x="9" y="10" width="6" height="3" fill={pal.dark} />
        <rect x="3" y="7" width="3" height="2" fill={pal.hi} />
        <rect x="10" y="7" width="3" height="2" fill={pal.hi} />
      </svg>
    );
  }
  if (s.includes('elytra')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="3" y="2" width="4" height="10" fill="#cbd5e1" />
        <rect x="9" y="2" width="4" height="10" fill="#cbd5e1" />
        <rect x="2" y="5" width="3" height="8" fill="#94a3b8" />
        <rect x="11" y="5" width="3" height="8" fill="#94a3b8" />
        <rect x="6" y="2" width="4" height="3" fill="#475569" />
      </svg>
    );
  }
  if (s.includes('apple')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="7" y="2" width="2" height="2" fill="#78350f" />
        <rect x="9" y="2" width="2" height="1" fill="#4ade80" />
        <rect x="4" y="4" width="8" height="9" fill={s.includes('gold') ? '#facc15' : '#ef4444'} />
        <rect x="3" y="5" width="10" height="7" fill={s.includes('gold') ? '#eab308' : '#dc2626'} />
        <rect x="5" y="13" width="6" height="1" fill={s.includes('gold') ? '#ca8a04' : '#991b1b'} />
        <rect x="5" y="5" width="2" height="3" fill={s.includes('gold') ? '#fef08a' : '#fca5a5'} />
      </svg>
    );
  }
  if (s.includes('totem')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="5" y="2" width="6" height="5" fill="#facc15" />
        <rect x="2" y="6" width="12" height="3" fill="#eab308" />
        <rect x="5" y="7" width="6" height="7" fill="#facc15" />
        <rect x="6" y="4" width="1" height="1" fill="#10b981" />
        <rect x="9" y="4" width="1" height="1" fill="#10b981" />
        <rect x="7" y="8" width="2" height="3" fill="#ca8a04" />
      </svg>
    );
  }
  if (s.includes('ender_pearl') || s.includes('ender_eye')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="5" y="2" width="6" height="12" fill="#064e3b" />
        <rect x="3" y="4" width="10" height="8" fill="#064e3b" />
        <rect x="4" y="3" width="8" height="10" fill="#0d9488" />
        <rect x="5" y="4" width="6" height="8" fill="#2dd4bf" />
        <rect x="6" y="5" width="2" height="2" fill="#ccfbf1" />
        <rect x="9" y="9" width="2" height="2" fill="#042f2e" />
      </svg>
    );
  }
  if (s.includes('ingot')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="3" y="6" width="10" height="5" fill={pal.dark} />
        <rect x="4" y="5" width="8" height="4" fill={pal.main} />
        <rect x="5" y="5" width="5" height="2" fill={pal.hi} />
      </svg>
    );
  }
  if (s.includes('bucket')) {
    const liquid = s.includes('water') ? '#38bdf8' : s.includes('lava') ? '#f97316' : s.includes('milk') ? '#ffffff' : null;
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="4" y="3" width="8" height="2" fill="#64748b" />
        <rect x="3" y="5" width="10" height="8" fill="#94a3b8" />
        <rect x="4" y="12" width="8" height="2" fill="#475569" />
        {liquid && <rect x="4" y="5" width="8" height="3" fill={liquid} />}
      </svg>
    );
  }
  if (s.includes('potion') || s.includes('bottle')) {
    const liq = s.includes('experience') ? '#84cc16' : s.includes('honey') ? '#f59e0b' : '#a855f7';
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="6" y="2" width="4" height="2" fill="#a86d3b" />
        <rect x="5" y="4" width="6" height="2" fill="#cbd5e1" />
        <rect x="3" y="6" width="10" height="8" fill="#64748b" />
        <rect x="4" y="8" width="8" height="5" fill={liq} />
        <rect x="4" y="8" width="2" height="3" fill="#ffffff" fillOpacity="0.6" />
      </svg>
    );
  }
  if (s.includes('book')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="3" y="2" width="10" height="12" fill="#7c2d12" />
        <rect x="4" y="3" width="8" height="10" fill="#9a3412" />
        <rect x="5" y="3" width="7" height="10" fill="#fef3c7" />
        <rect x="6" y="2" width="6" height="10" fill="#b45309" />
        {s.includes('enchanted') && <rect x="7" y="6" width="4" height="2" fill="#facc15" />}
      </svg>
    );
  }
  if (s.includes('beef') || s.includes('pork') || s.includes('steak') || s.includes('bread')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="3" y="4" width="10" height="8" fill="#7c2d12" />
        <rect x="4" y="3" width="8" height="10" fill="#9a3412" />
        <rect x="5" y="5" width="6" height="6" fill="#d97706" />
        <rect x="6" y="6" width="2" height="2" fill="#fde68a" />
      </svg>
    );
  }
  if (s.includes('torch')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="7" y="6" width="2" height="9" fill="#92400e" />
        <rect x="6" y="3" width="4" height="4" fill={s.includes('soul') ? '#38bdf8' : '#f97316'} />
        <rect x="7" y="2" width="2" height="4" fill={s.includes('soul') ? '#bae6fd' : '#facc15'} />
      </svg>
    );
  }
  if (s.includes('diamond') || s.includes('emerald')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="5" y="2" width="6" height="12" fill={pal.dark} />
        <rect x="3" y="4" width="10" height="8" fill={pal.main} />
        <rect x="5" y="4" width="4" height="4" fill={pal.hi} />
      </svg>
    );
  }
  if (s.includes('tnt')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="2" y="2" width="12" height="12" fill="#dc2626" />
        <rect x="2" y="6" width="12" height="4" fill="#f3f4f6" />
        <rect x="4" y="7" width="2" height="2" fill="#111" />
        <rect x="7" y="7" width="2" height="2" fill="#111" />
        <rect x="10" y="7" width="2" height="2" fill="#111" />
      </svg>
    );
  }
  if (s.includes('bow')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="4" y="2" width="4" height="2" fill="#92400e" />
        <rect x="8" y="3" width="3" height="2" fill="#b45309" />
        <rect x="10" y="5" width="2" height="6" fill="#92400e" />
        <rect x="8" y="11" width="3" height="2" fill="#b45309" />
        <rect x="4" y="12" width="4" height="2" fill="#92400e" />
        <rect x="4" y="4" width="1" height="8" fill="#e5e7eb" />
      </svg>
    );
  }
  if (s.includes('arrow')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="11" y="2" width="3" height="3" fill="#cbd5e1" />
        <rect x="9" y="5" width="2" height="2" fill="#92400e" />
        <rect x="7" y="7" width="2" height="2" fill="#92400e" />
        <rect x="5" y="9" width="2" height="2" fill="#92400e" />
        <rect x="2" y="11" width="3" height="3" fill="#f8fafc" />
      </svg>
    );
  }
  if (s.includes('shield')) {
    return (
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <rect x="3" y="2" width="10" height="12" fill="#92400e" />
        <rect x="2" y="2" width="2" height="12" fill="#94a3b8" />
        <rect x="12" y="2" width="2" height="12" fill="#94a3b8" />
        <rect x="4" y="2" width="8" height="2" fill="#cbd5e1" />
        <rect x="4" y="12" width="8" height="2" fill="#64748b" />
        <rect x="7" y="6" width="2" height="4" fill="#e2e8f0" />
      </svg>
    );
  }

  // Дефолтная пиксельная текстура блока/предмета (с гранями и бликом в стиле Minecraft)
  return (
    <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
      <rect x="2" y="2" width="12" height="12" fill={pal.main} />
      <rect x="2" y="2" width="12" height="3" fill={pal.hi} fillOpacity="0.45" />
      <rect x="2" y="11" width="12" height="3" fill={pal.dark} fillOpacity="0.65" />
      <rect x="4" y="4" width="3" height="3" fill={pal.hi} fillOpacity="0.35" />
      <rect x="9" y="8" width="3" height="3" fill={pal.dark} fillOpacity="0.4" />
    </svg>
  );
};
