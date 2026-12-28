import React, { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { api, type PlayerInventoryResponse, type InventoryItemDto } from '../services/api';
import { useToast } from './Toast';
import {
  EFFECTS_LIST,
  formatItemNameRu,
  getItemColor,
  getLocalAvatarDataUri,
  getLocalBodyDataUri,
} from '../data/mcItemsAndEffects';
import { McItemTexture } from './McItemTexture';
import './PlayerInventoryModal.css';

interface PlayerInventoryModalProps {
  playerName: string | null;
  onClose: () => void;
}

function toRoman(num: number): string {
  const map: Record<number, string> = {
    1: 'I',
    2: 'II',
    3: 'III',
    4: 'IV',
    5: 'V',
    6: 'VI',
    7: 'VII',
    8: 'VIII',
    9: 'IX',
    10: 'X',
  };
  return map[num] || String(num);
}

function shadeHex(hex: string, percent: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  const r = Math.min(255, Math.max(0, ((num >> 16) & 0xff) + percent));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 0xff) + percent));
  const b = Math.min(255, Math.max(0, (num & 0xff) + percent));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

const McPotionBottle: React.FC<{
  color: string;
  size?: number;
  type?: 'buff' | 'debuff';
  glow?: boolean;
  animated?: boolean;
}> = ({ color, size = 26, type = 'buff', glow = true, animated = false }) => {
  const liquidMain = color || '#a855f7';
  const liquidLight = shadeHex(liquidMain, 48);
  const liquidDark = shadeHex(liquidMain, -48);
  const isSplash = type === 'debuff';

  return (
    <span
      className={`mc-potion-bottle ${animated ? 'animated-sway' : ''}`}
      style={{ width: size, height: size }}
    >
      {glow && <span className="bottle-glow" style={{ background: liquidMain }} />}
      {isSplash ? (
        <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges">
          <rect x="7" y="1" width="3" height="1" fill="#181210" />
          <rect x="6" y="2" width="1" height="1" fill="#181210" />
          <rect x="7" y="2" width="2" height="1" fill="#a86d3b" />
          <rect x="9" y="2" width="1" height="1" fill="#6b4220" />
          <rect x="10" y="2" width="1" height="1" fill="#181210" />
          <rect x="5" y="3" width="1" height="2" fill="#273244" />
          <rect x="6" y="3" width="3" height="1" fill="#cbd5e1" />
          <rect x="9" y="3" width="1" height="1" fill="#64748b" />
          <rect x="10" y="3" width="1" height="1" fill="#273244" />
          <rect x="6" y="4" width="3" height="1" fill="#94a3b8" />
          <rect x="9" y="4" width="1" height="1" fill="#273244" />
          <rect x="4" y="5" width="8" height="1" fill="#273244" />
          <rect x="3" y="6" width="1" height="1" fill="#273244" />
          <rect x="12" y="6" width="1" height="1" fill="#273244" />
          <rect x="2" y="7" width="1" height="5" fill="#273244" />
          <rect x="13" y="7" width="1" height="5" fill="#273244" />
          <rect x="3" y="12" width="1" height="1" fill="#273244" />
          <rect x="12" y="12" width="1" height="1" fill="#273244" />
          <rect x="4" y="13" width="8" height="1" fill="#273244" />
          <rect x="4" y="6" width="8" height="1" fill="#dbeafe" fillOpacity="0.4" />
          <rect x="3" y="7" width="10" height="5" fill="#cbd5e1" fillOpacity="0.25" />
          <rect x="4" y="12" width="8" height="1" fill="#94a3b8" fillOpacity="0.35" />
          <rect x="4" y="7" width="8" height="1" fill={liquidLight} />
          <rect x="3" y="8" width="10" height="4" fill={liquidMain} />
          <rect x="4" y="12" width="8" height="1" fill={liquidDark} />
          <rect x="10" y="8" width="3" height="4" fill={liquidDark} fillOpacity="0.65" />
          <rect x="3" y="11" width="10" height="1" fill={liquidDark} fillOpacity="0.7" />
          <rect x="4" y="6" width="2" height="1" fill="#ffffff" fillOpacity="0.85" />
          <rect x="3" y="8" width="1" height="3" fill="#ffffff" fillOpacity="0.75" />
          <rect x="4" y="8" width="1" height="1" fill="#ffffff" fillOpacity="0.9" />
          <rect x="7" y="10" width="1" height="1" className="mc-potion-bubble-px" fill="#ffffff" fillOpacity="0.85" />
          <rect
            x="9"
            y="9"
            width="1"
            height="1"
            className="mc-potion-bubble-px"
            style={{ animationDelay: '0.7s' }}
            fill="#ffffff"
            fillOpacity="0.7"
          />
        </svg>
      ) : (
        <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges">
          <rect x="6" y="1" width="4" height="1" fill="#181210" />
          <rect x="5" y="2" width="1" height="2" fill="#181210" />
          <rect x="10" y="2" width="1" height="2" fill="#181210" />
          <rect x="6" y="2" width="3" height="1" fill="#c48a47" />
          <rect x="9" y="2" width="1" height="1" fill="#8b5a2b" />
          <rect x="6" y="3" width="4" height="1" fill="#7c4d25" />
          <rect x="4" y="3" width="1" height="1" fill="#273244" />
          <rect x="11" y="3" width="1" height="1" fill="#273244" />
          <rect x="5" y="4" width="6" height="1" fill="#cbd5e1" />
          <rect x="5" y="4" width="1" height="1" fill="#f8fafc" />
          <rect x="10" y="4" width="1" height="1" fill="#64748b" />
          <rect x="5" y="5" width="1" height="1" fill="#273244" />
          <rect x="10" y="5" width="1" height="1" fill="#273244" />
          <rect x="6" y="5" width="4" height="1" fill="#94a3b8" fillOpacity="0.65" />
          <rect x="4" y="6" width="2" height="1" fill="#273244" />
          <rect x="10" y="6" width="2" height="1" fill="#273244" />
          <rect x="3" y="7" width="1" height="1" fill="#273244" />
          <rect x="12" y="7" width="1" height="1" fill="#273244" />
          <rect x="2" y="8" width="1" height="5" fill="#273244" />
          <rect x="13" y="8" width="1" height="5" fill="#273244" />
          <rect x="3" y="13" width="1" height="1" fill="#273244" />
          <rect x="12" y="13" width="1" height="1" fill="#273244" />
          <rect x="4" y="14" width="8" height="1" fill="#273244" />
          <rect x="6" y="6" width="4" height="1" fill="#dbeafe" fillOpacity="0.45" />
          <rect x="4" y="7" width="8" height="1" fill="#e2e8f0" fillOpacity="0.38" />
          <rect x="3" y="8" width="10" height="1" fill={liquidLight} />
          <rect x="3" y="9" width="10" height="4" fill={liquidMain} />
          <rect x="4" y="13" width="8" height="1" fill={liquidDark} />
          <rect x="10" y="9" width="3" height="4" fill={liquidDark} fillOpacity="0.58" />
          <rect x="3" y="12" width="10" height="1" fill={liquidDark} fillOpacity="0.65" />
          <rect x="4" y="7" width="2" height="1" fill="#ffffff" fillOpacity="0.88" />
          <rect x="4" y="9" width="1" height="3" fill="#ffffff" fillOpacity="0.8" />
          <rect x="5" y="9" width="1" height="1" fill="#ffffff" fillOpacity="0.95" />
          <rect x="7" y="11" width="1" height="1" className="mc-potion-bubble-px" fill="#ffffff" fillOpacity="0.85" />
          <rect
            x="9"
            y="10"
            width="1"
            height="1"
            className="mc-potion-bubble-px"
            style={{ animationDelay: '0.8s' }}
            fill="#ffffff"
            fillOpacity="0.72"
          />
        </svg>
      )}
    </span>
  );
};

const McHeart: React.FC<{ state: 'full' | 'half' | 'empty'; lowHp?: boolean; pop?: boolean; delay?: number }> = ({
  state,
  lowHp,
  pop,
  delay = 0,
}) => (
  <svg
    viewBox="0 0 9 9"
    className={`mc-stat-icon ${lowHp ? 'low-hp' : ''} ${pop ? 'pop' : ''}`}
    style={{ animationDelay: `${delay}ms` }}
    shapeRendering="crispEdges"
  >
    <path d="M1 1h2v1h1v1h1V2h1V1h2v1h1v3H8v1H7v1H6v1H5v1H4V8H3V7H2V6H1V5H0V2h1V1z" fill="#111114" />
    {state === 'full' && (
      <>
        <path d="M1 2h2v1h1v1h1V3h1V2h2v3H7v1H6v1H5v1H4V7H3V6H2V5H1V2z" fill="#ef4444" />
        <rect x="2" y="2" width="1" height="1" fill="#fca5a5" />
      </>
    )}
    {state === 'half' && (
      <>
        <path d="M1 2h2v1h1v1h1v4H4V7H3V6H2V5H1V2z" fill="#ef4444" />
        <rect x="2" y="2" width="1" height="1" fill="#fca5a5" />
      </>
    )}
    {state === 'empty' && (
      <path d="M1 2h2v1h1v1h1V3h1V2h2v3H7v1H6v1H5v1H4V7H3V6H2V5H1V2z" fill="#3a1919" />
    )}
  </svg>
);

const McFood: React.FC<{ state: 'full' | 'half' | 'empty'; pop?: boolean; delay?: number }> = ({
  state,
  pop,
  delay = 0,
}) => (
  <svg
    viewBox="0 0 9 9"
    className={`mc-stat-icon ${pop ? 'pop' : ''}`}
    style={{ animationDelay: `${delay}ms` }}
    shapeRendering="crispEdges"
  >
    <path d="M4 1h3v1h1v3H7v1H5v1H4v1H2V7H1V6h1V5h1V4h1V1z" fill="#111114" />
    {state === 'full' && (
      <>
        <path d="M4 2h3v3H6v1H4V5H3V4h1V2z" fill="#d97706" />
        <rect x="2" y="6" width="1" height="1" fill="#fef3c7" />
        <rect x="5" y="2" width="1" height="1" fill="#fbbf24" />
      </>
    )}
    {state === 'half' && (
      <>
        <path d="M4 2h2v3H4V2z" fill="#d97706" />
        <rect x="2" y="6" width="1" height="1" fill="#fef3c7" />
      </>
    )}
    {state === 'empty' && <path d="M4 2h3v3H6v1H4V5H3V4h1V2z" fill="#382516" />}
  </svg>
);

export const PlayerInventoryModal: React.FC<PlayerInventoryModalProps> = ({
  playerName,
  onClose,
}) => {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isClassicTheme, setIsClassicTheme] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [damageShake, setDamageShake] = useState(false);
  const [popHearts, setPopHearts] = useState(false);
  const [popFood, setPopFood] = useState(false);
  const [selectedHotbar, setSelectedHotbar] = useState(0);
  const [justDropped, setJustDropped] = useState<{ container: string; slot: number } | null>(null);

  const [data, setData] = useState<PlayerInventoryResponse | null>(null);
  const [dragSource, setDragSource] = useState<{
    container: 'inventory' | 'enderChest';
    slot: number;
  } | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  const [selectedEffectId, setSelectedEffectId] = useState('speed');
  const [effectDuration, setEffectDuration] = useState(60);
  const [effectLevel, setEffectLevel] = useState(2);
  const [searchQuery, setSearchQuery] = useState('');
  const [effectFilter, setEffectFilter] = useState<'all' | 'buff' | 'debuff'>('all');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const [tooltip, setTooltip] = useState<{
    item: InventoryItemDto;
    label?: string;
    x: number;
    y: number;
  } | null>(null);

  const [skinTilt, setSkinTilt] = useState({ x: 0, y: 0 });
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const playSound = useCallback(
    (type: 'click' | 'pop' | 'heal' | 'eat' | 'hurt' | 'potion' | 'delete') => {
      if (!soundEnabled) return;
      try {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!audioCtxRef.current) audioCtxRef.current = new AudioCtor();
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') ctx.resume();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (type === 'click') {
          osc.type = 'square';
          osc.frequency.setValueAtTime(520, now);
          osc.frequency.exponentialRampToValueAtTime(220, now + 0.045);
          gain.gain.setValueAtTime(0.05, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
          osc.start(now);
          osc.stop(now + 0.05);
        } else if (type === 'pop') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(340, now);
          osc.frequency.exponentialRampToValueAtTime(760, now + 0.07);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
          osc.start(now);
          osc.stop(now + 0.08);
        } else if (type === 'heal') {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(523.25, now);
          osc.frequency.setValueAtTime(659.25, now + 0.07);
          osc.frequency.setValueAtTime(783.99, now + 0.14);
          osc.frequency.setValueAtTime(1046.5, now + 0.21);
          gain.gain.setValueAtTime(0.08, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
          osc.start(now);
          osc.stop(now + 0.35);
        } else if (type === 'eat') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(190, now);
          osc.frequency.setValueAtTime(260, now + 0.06);
          osc.frequency.setValueAtTime(160, now + 0.12);
          gain.gain.setValueAtTime(0.06, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
          osc.start(now);
          osc.stop(now + 0.2);
        } else if (type === 'hurt') {
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(170, now);
          osc.frequency.exponentialRampToValueAtTime(55, now + 0.22);
          gain.gain.setValueAtTime(0.12, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
          osc.start(now);
          osc.stop(now + 0.25);
        } else if (type === 'potion') {
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(400, now);
          osc.frequency.exponentialRampToValueAtTime(1100, now + 0.18);
          gain.gain.setValueAtTime(0.07, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
          osc.start(now);
          osc.stop(now + 0.23);
        } else if (type === 'delete') {
          osc.type = 'square';
          osc.frequency.setValueAtTime(240, now);
          osc.frequency.exponentialRampToValueAtTime(90, now + 0.1);
          gain.gain.setValueAtTime(0.07, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
          osc.start(now);
          osc.stop(now + 0.12);
        }
      } catch {
        // ignore audio errors
      }
    },
    [soundEnabled]
  );

  const loadData = useCallback(async () => {
    if (!playerName) return;
    setLoading(true);
    try {
      const res = await api.getPlayerInventory(playerName);
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [playerName]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  if (!playerName) return null;

  const invMap = new Map<number, InventoryItemDto>();
  const enderMap = new Map<number, InventoryItemDto>();
  data?.inventory.forEach((item) => invMap.set(item.slot, item));
  data?.enderChest.forEach((item) => enderMap.set(item.slot, item));

  const filteredEffects = EFFECTS_LIST.filter((ef) => {
    if (effectFilter !== 'all' && ef.type !== effectFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      ef.label.toLowerCase().includes(q) ||
      ef.id.toLowerCase().includes(q) ||
      `minecraft:${ef.id}`.includes(q) ||
      ef.short.toLowerCase().includes(q)
    );
  });

  const selectedEffectMeta = EFFECTS_LIST.find((x) => x.id === selectedEffectId) || EFFECTS_LIST[0];

  const handleDrop = async (targetContainer: 'inventory' | 'enderChest', targetSlot: number) => {
    setDragOverKey(null);
    if (!dragSource || busy) return;
    if (dragSource.container === targetContainer && dragSource.slot === targetSlot) {
      setDragSource(null);
      return;
    }
    setBusy(true);
    try {
      const res = await api.movePlayerItem(
        playerName,
        dragSource.container,
        dragSource.slot,
        targetContainer,
        targetSlot
      );
      if (res.success) {
        playSound('pop');
        setJustDropped({ container: targetContainer, slot: targetSlot });
        setTimeout(() => setJustDropped(null), 350);
        toast.success('Перемещено', res.message || 'Предмет перемещён');
        await loadData();
      } else {
        toast.warning('Нельзя переместить', res.message || 'Ошибка перемещения');
      }
    } finally {
      setDragSource(null);
      setBusy(false);
    }
  };

  const handleDeleteSlot = async (
    container: 'inventory' | 'enderChest',
    slot: number,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    if (busy) return;
    setTooltip(null);
    setBusy(true);
    try {
      const res = await api.deletePlayerItem(playerName, container, slot);
      if (res.success) {
        playSound('delete');
        toast.info('Удалено', res.message || 'Предмет удалён');
        await loadData();
      } else {
        toast.error('Ошибка', res.message || 'Не удалось удалить предмет');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAction = async (action: 'feed' | 'heal' | 'kill') => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.performPlayerAction(playerName, action);
      if (res.success) {
        if (action === 'feed') {
          playSound('eat');
          setPopFood(true);
          setTimeout(() => setPopFood(false), 500);
        } else if (action === 'heal') {
          playSound('heal');
          setPopHearts(true);
          setTimeout(() => setPopHearts(false), 500);
        } else if (action === 'kill') {
          playSound('hurt');
          setDamageShake(true);
          setTimeout(() => setDamageShake(false), 450);
        }
        toast.success('Выполнено', res.message);
        await loadData();
      } else {
        toast.error('Ошибка', res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGiveEffect = async (chosenEffectId?: string) => {
    if (busy) return;
    const targetEff = chosenEffectId || selectedEffectId;
    setBusy(true);
    try {
      const res = await api.performPlayerAction(playerName, 'effect', {
        id: targetEff,
        duration: effectDuration,
        amplifier: Math.max(0, effectLevel - 1),
      });
      if (res.success) {
        playSound('potion');
        toast.success('Эффект выдан', res.message);
        await loadData();
      } else {
        toast.error('Ошибка', res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleClearEffect = async (effectId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await api.performPlayerAction(playerName, 'clear_effect', effectId);
      if (res.success) {
        playSound('delete');
        toast.info('Эффект снят', res.message);
        await loadData();
      } else {
        toast.error('Ошибка', res.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const hp = Math.round(Math.max(0, Math.min(20, data?.health ?? 20)));
  const food = Math.round(Math.max(0, Math.min(20, data?.foodLevel ?? 20)));

  const renderSlot = (
    container: 'inventory' | 'enderChest',
    slot: number,
    opts?: { label?: string; silhouette?: string; isHotbar?: boolean; hotbarNum?: string }
  ) => {
    const item = container === 'inventory' ? invMap.get(slot) : enderMap.get(slot);
    const key = `${container}-${slot}`;
    const isDragging = dragSource?.container === container && dragSource?.slot === slot;
    const isDragOver = dragOverKey === key;
    const isJustDropped = justDropped?.container === container && justDropped?.slot === slot;
    const isEnchanted = Boolean(item && item.id.includes('enchanted'));

    return (
      <div
        key={key}
        draggable={Boolean(item)}
        onClick={() => {
          if (opts?.isHotbar) {
            setSelectedHotbar(slot);
            playSound('click');
          }
        }}
        onDragStart={() => {
          if (!item) return;
          setTooltip(null);
          setDragSource({ container, slot });
          playSound('click');
        }}
        onDragEnd={() => {
          setDragSource(null);
          setDragOverKey(null);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (dragOverKey !== key) setDragOverKey(key);
        }}
        onDragLeave={() => {
          if (dragOverKey === key) setDragOverKey(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          handleDrop(container, slot);
        }}
        onMouseEnter={(e) => item && setTooltip({ item, label: opts?.label, x: e.clientX, y: e.clientY })}
        onMouseMove={(e) => item && setTooltip({ item, label: opts?.label, x: e.clientX, y: e.clientY })}
        onMouseLeave={() => setTooltip(null)}
        className={`mc-slot ${item ? 'has-item' : ''} ${
          opts?.isHotbar && selectedHotbar === slot ? 'hotbar-selected' : ''
        } ${isDragging ? 'dragging' : ''} ${isDragOver ? 'drag-over' : ''} ${
          isJustDropped ? 'just-dropped' : ''
        }`}
      >
        {opts?.hotbarNum && (
          <span className="absolute top-0.5 left-1 text-[9px] text-white/35 pointer-events-none">
            {opts.hotbarNum}
          </span>
        )}

        {item ? (
          <>
            <div className="mc-item-visual">
              <McItemTexture id={item.id} />
            </div>
            {isEnchanted && <div className="mc-enchanted-glint" />}
            {item.count > 1 && <span className="mc-item-count">{item.count}</span>}
            <button
              type="button"
              onClick={(e) => handleDeleteSlot(container, slot, e)}
              className="mc-slot-delete-btn"
              title="Удалить предмет"
            >
              ×
            </button>
          </>
        ) : (
          <div className="opacity-35 pointer-events-none flex flex-col items-center justify-center text-[10px] text-[var(--mc-text-muted)] text-center">
            {opts?.silhouette ? <span className="text-[16px]">{opts.silhouette}</span> : null}
          </div>
        )}
      </div>
    );
  };

  return createPortal(
    <div
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      className={`mc-inv-overlay fixed inset-0 z-[10000] bg-black/75 backdrop-blur-sm flex items-start justify-center pt-[44px] px-3 pb-3 overflow-y-auto ${
        isClassicTheme ? 'theme-classic' : ''
      }`}
    >
      <div
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        className={`dark-surface mc-window my-auto max-h-[calc(100vh-56px)] overflow-y-auto ${
          isExpanded ? 'expanded' : ''
        } ${damageShake ? 'damage-shake' : ''}`}
        role="dialog"
        aria-label="Инвентарь игрока"
      >
        {/* HEADER */}
        <div className="mc-header" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="mc-avatar-frame">
              <img src={getLocalAvatarDataUri(playerName)} alt={playerName} />
              {data?.isOnline && <span className="mc-online-dot" title="Онлайн" />}
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="mc-player-name truncate">{playerName}</h1>
                <span className={`mc-status-badge ${data?.isOnline ? 'online' : 'offline'}`}>
                  {data?.isOnline ? '● ОНЛАЙН' : '○ ОФЛАЙН'}
                </span>
                <span className="mc-gamemode-badge">ВЫЖИВАНИЕ</span>
              </div>

              <div className="flex flex-wrap items-center gap-4 mt-1.5">
                <div className="flex items-center gap-0.5" title={`Здоровье: ${hp}/20`}>
                  {Array.from({ length: 10 }, (_, i) => {
                    const val = hp - i * 2;
                    const st = val >= 2 ? 'full' : val >= 1 ? 'half' : 'empty';
                    return (
                      <McHeart
                        key={i}
                        state={st}
                        lowHp={hp > 0 && hp <= 6}
                        pop={popHearts}
                        delay={i * 30}
                      />
                    );
                  })}
                  <span className="text-xs font-bold ml-1.5 text-[var(--mc-text-muted)] min-w-[38px]">
                    {hp}/20
                  </span>
                </div>

                <div className="flex items-center gap-0.5" title={`Голод: ${food}/20`}>
                  {Array.from({ length: 10 }, (_, i) => {
                    const val = food - i * 2;
                    const st = val >= 2 ? 'full' : val >= 1 ? 'half' : 'empty';
                    return <McFood key={i} state={st} pop={popFood} delay={i * 30} />;
                  })}
                  <span className="text-xs font-bold ml-1.5 text-[var(--mc-text-muted)] min-w-[38px]">
                    {food}/20
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              className="mc-btn"
              onClick={() => {
                setIsClassicTheme((v) => !v);
                playSound('click');
              }}
              title="Переключить стиль интерфейса"
            >
              <span>{isClassicTheme ? '🧱 Классика' : '🎨 Сланец'}</span>
            </button>
            <button
              type="button"
              className="mc-btn mc-btn-icon"
              onClick={() => setSoundEnabled((v) => !v)}
              title={soundEnabled ? 'Звуки 8-бит: Вкл' : 'Звуки 8-бит: Выкл'}
            >
              {soundEnabled ? '🔊' : '🔇'}
            </button>
            <button
              type="button"
              className="mc-btn mc-btn-icon"
              onClick={() => {
                playSound('click');
                loadData();
              }}
              disabled={loading}
              title="Обновить инвентарь"
            >
              <span className={loading ? 'inline-block animate-spin' : ''}>↻</span>
            </button>
            <button
              type="button"
              className="mc-btn mc-btn-icon"
              onClick={() => {
                setIsExpanded((v) => !v);
                playSound('click');
              }}
              title={isExpanded ? 'Свернуть окно' : 'Развернуть на весь экран'}
            >
              {isExpanded ? '🗗' : '⛶'}
            </button>
            <button
              type="button"
              className="mc-btn mc-btn-icon mc-btn-crimson"
              onClick={() => {
                playSound('click');
                onClose();
              }}
              title="Закрыть"
            >
              ✕
            </button>
          </div>
        </div>

        {/* ACTIONS & SEARCHABLE POTION PANEL */}
        <div className="mc-panel-box actions-panel">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAction('feed')}
                className="mc-btn mc-btn-amber"
              >
                🍖 <span>Накормить</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAction('heal')}
                className="mc-btn mc-btn-emerald"
              >
                ❤️ <span>Излечить</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAction('kill')}
                className="mc-btn mc-btn-crimson"
              >
                💀 <span>Убить</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                min={1}
                max={99999}
                value={effectDuration}
                onChange={(e) => setEffectDuration(Number(e.target.value) || 30)}
                className="mc-input"
                title="Длительность (сек)"
              />
              <span className="text-[13px] font-semibold text-[var(--mc-text-muted)]">сек</span>
              <input
                type="number"
                min={1}
                max={255}
                value={effectLevel}
                onChange={(e) => setEffectLevel(Number(e.target.value) || 1)}
                className="mc-input"
                style={{ width: 54 }}
                title="Уровень эффекта"
              />
              <span className="text-[13px] font-semibold text-[var(--mc-text-muted)]">ур.</span>
            </div>
          </div>

          {/* Searchable Effect Picker Row */}
          <div className="mt-3 flex flex-wrap items-stretch gap-2.5">
            <div className="relative flex-1 min-w-[240px]" ref={searchContainerRef}>
              <div className={`mc-effect-search-box ${dropdownOpen ? 'focused' : ''}`}>
                <span className="text-sm opacity-80 shrink-0">🔍</span>
                <span
                  className="w-[30px] h-[30px] bg-[#1a1c24] border-2 border-[#090a0e] inline-flex items-center justify-center shrink-0"
                  title={selectedEffectMeta.label}
                >
                  <McPotionBottle
                    color={selectedEffectMeta.color}
                    size={24}
                    type={selectedEffectMeta.type}
                    glow
                    animated
                  />
                </span>
                <input
                  type="text"
                  value={searchQuery}
                  onFocus={() => setDropdownOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setHighlightedIdx(0);
                    setDropdownOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setDropdownOpen(true);
                      if (filteredEffects.length > 0) {
                        setHighlightedIdx((idx) => (idx + 1) % filteredEffects.length);
                      }
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setDropdownOpen(true);
                      if (filteredEffects.length > 0) {
                        setHighlightedIdx((idx) => (idx - 1 + filteredEffects.length) % filteredEffects.length);
                      }
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      if (dropdownOpen && filteredEffects.length > 0) {
                        const picked = filteredEffects[highlightedIdx] || filteredEffects[0];
                        setSelectedEffectId(picked.id);
                        setSearchQuery('');
                        setDropdownOpen(false);
                        handleGiveEffect(picked.id);
                      } else {
                        handleGiveEffect(selectedEffectId);
                      }
                    } else if (e.key === 'Escape') {
                      setDropdownOpen(false);
                    }
                  }}
                  placeholder="Найти эффект (Скорость, Сила, Отравление, Невидимость)..."
                  className="flex-1 min-w-0 bg-transparent border-none outline-none text-white text-sm font-semibold py-0.5 select-text placeholder:text-gray-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setHighlightedIdx(0);
                      playSound('click');
                    }}
                    className="w-[22px] h-[22px] bg-[#2b2d36] hover:bg-red-600 border-2 border-[#090a0e] text-gray-200 text-xs font-bold flex items-center justify-center shrink-0"
                    title="Очистить поиск"
                  >
                    ×
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    playSound('click');
                    setDropdownOpen((v) => !v);
                  }}
                  className={`text-gray-400 text-xs px-1 transition-transform ${
                    dropdownOpen ? 'rotate-180 text-[var(--mc-ender)]' : ''
                  }`}
                  title="Показать все эффекты"
                >
                  ▼
                </button>
              </div>

              {dropdownOpen && (
                <div className="mc-effect-dropdown" role="listbox">
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2 bg-[#101219] border-b-2 border-[#090a0e] flex-wrap">
                    <div className="flex gap-1.5">
                      {(['all', 'buff', 'debuff'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => {
                            playSound('click');
                            setEffectFilter(tab);
                            setHighlightedIdx(0);
                          }}
                          className={`text-[11px] font-bold px-2.5 py-0.5 border-2 border-[#090a0e] cursor-pointer ${
                            effectFilter === tab
                              ? 'bg-[#7e22ce] text-white'
                              : 'bg-[#232632] text-gray-400 hover:text-white'
                          }`}
                        >
                          {tab === 'all' ? 'Все' : tab === 'buff' ? 'Положительные' : 'Отрицательные'}
                        </button>
                      ))}
                    </div>
                    <span className="text-[11px] text-gray-400">Найдено: {filteredEffects.length}</span>
                  </div>

                  <div className="max-h-[260px] overflow-y-auto p-1.5 flex flex-col gap-1">
                    {filteredEffects.length === 0 ? (
                      <div className="py-5 px-3 text-center text-gray-400 text-xs">
                        Эффект «<strong>{searchQuery}</strong>» не найден.
                      </div>
                    ) : (
                      filteredEffects.map((ef, idx) => (
                        <div
                          key={ef.id}
                          role="option"
                          aria-selected={ef.id === selectedEffectId}
                          style={{ '--potion-color': ef.color } as React.CSSProperties}
                          onMouseEnter={() => setHighlightedIdx(idx)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setSelectedEffectId(ef.id);
                            setSearchQuery('');
                            setDropdownOpen(false);
                            handleGiveEffect(ef.id);
                          }}
                          className={`mc-effect-option ${
                            idx === highlightedIdx ? 'highlighted' : ''
                          } ${ef.id === selectedEffectId ? 'is-selected' : ''}`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-[34px] h-[34px] bg-[#13151d] border-2 border-[#090a0e] inline-flex items-center justify-center shrink-0">
                              <McPotionBottle color={ef.color} size={28} type={ef.type} glow />
                            </span>
                            <div className="flex flex-col min-w-0">
                              <span className="text-sm font-bold text-gray-100 leading-tight truncate">
                                {ef.label}
                              </span>
                              <span className="text-[11px] text-gray-400 font-mono truncate">
                                {ef.short}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 border-2 border-[#090a0e] ${
                                ef.type === 'buff'
                                  ? 'bg-green-600/25 text-green-400'
                                  : 'bg-red-600/25 text-red-400'
                              }`}
                            >
                              {ef.type === 'buff' ? 'БАФФ' : 'ДЕБАФФ'}
                            </span>
                            <span className="text-[11px] font-bold px-2 py-0.5 bg-[#7e22ce] text-white border-2 border-[#090a0e]">
                              + {toRoman(effectLevel)}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => handleGiveEffect(selectedEffectId)}
              className="mc-btn mc-btn-ender min-w-[220px]"
            >
              <McPotionBottle
                color={selectedEffectMeta.color}
                size={20}
                type={selectedEffectMeta.type}
                glow={false}
              />
              <span>
                Выдать: {selectedEffectMeta.label} {toRoman(effectLevel)}
              </span>
            </button>
          </div>

          {/* Active NBT Effects с кнопкой-крестиком снятия */}
          <div className="flex flex-wrap items-center gap-2 mt-3 pt-2.5 border-t-2 border-dashed border-white/15">
            {data?.effects && data.effects.length > 0 ? (
              <>
                <span className="text-xs font-bold text-[var(--mc-text-muted)]">Активные эффекты:</span>
                {data.effects.map((ef, idx) => {
                  const cleanId = ef.id.replace(/^minecraft:/, '').toLowerCase();
                  const meta = EFFECTS_LIST.find(
                    (x) => x.id === cleanId || cleanId.includes(x.id)
                  );
                  const color = meta ? meta.color : '#a855f7';
                  const type = meta ? meta.type : 'buff';
                  return (
                    <span key={`${ef.id}-${idx}`} className="mc-active-effect-pill">
                      <McPotionBottle color={color} size={22} type={type} glow animated />
                      <strong>
                        {meta ? meta.label : `Эффект (${cleanId})`} {toRoman(ef.amplifier + 1)}
                      </strong>
                      <span className="font-mono text-[10px] text-[#facc15]">{ef.duration}с</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleClearEffect(ef.id)}
                        className="ml-0.5 w-5 h-5 flex items-center justify-center text-gray-400 hover:text-red-400 hover:bg-red-500/15 rounded font-bold text-sm leading-none transition-colors cursor-pointer"
                        title="Снять эффект"
                        aria-label={`Снять эффект ${meta ? meta.label : cleanId}`}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </>
            ) : (
              <span className="text-xs text-[var(--mc-text-muted)]">
                Активные эффекты: нет активных зелий
              </span>
            )}
          </div>
        </div>

        {/* Warning if playerdata doesn't exist */}
        {!data?.hasDataFile && !loading && (
          <div className="flex items-center gap-2.5 px-3 py-2.5 bg-amber-900/25 border-[3px] border-amber-500 text-amber-200 text-[13px]">
            <span>⚠️</span>
            <span>
              {data?.message || 'Файл данных игрока ещё не создан. Игрок должен хотя бы раз зайти в мир.'}
            </span>
          </div>
        )}

        {/* INVENTORY + ENDER CHEST */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 flex-1">
          {/* LEFT: PLAYER INVENTORY */}
          <div className="mc-panel-box">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-xs font-bold">
                <span>🎒</span>
                <span>ИНВЕНТАРЬ ИГРОКА</span>
              </div>
              <span className="text-xs text-[var(--mc-text-muted)]">Перетаскивай предметы</span>
            </div>

            {/* Character Stage */}
            <div
              className="mc-character-stage"
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = ((e.clientX - rect.left) / rect.width - 0.5) * 26;
                const y = ((e.clientY - rect.top) / rect.height - 0.5) * -16;
                setSkinTilt({ x, y });
              }}
              onMouseLeave={() => setSkinTilt({ x: 0, y: 0 })}
            >
              <div className="flex flex-col gap-1.5">
                {renderSlot('inventory', 103, { label: 'Шлем', silhouette: '🪖' })}
                {renderSlot('inventory', 102, { label: 'Кираса', silhouette: '🦺' })}
                {renderSlot('inventory', 101, { label: 'Поножи', silhouette: '👖' })}
                {renderSlot('inventory', 100, { label: 'Ботинки', silhouette: '🥾' })}
              </div>

              <div className="flex flex-col items-center justify-center gap-2 min-h-[190px]">
                <div
                  className="mc-skin-body-wrap"
                  style={{
                    transform:
                      skinTilt.x !== 0 || skinTilt.y !== 0
                        ? `rotateY(${skinTilt.x}deg) rotateX(${skinTilt.y}deg)`
                        : undefined,
                  }}
                >
                  <img
                    src={getLocalBodyDataUri(playerName)}
                    alt={playerName}
                    className="h-[144px] object-contain drop-shadow-[0_12px_8px_rgba(0,0,0,0.72)] block"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
                <div className="mc-skin-shadow" />
                {data?.uuid && (
                  <div className="text-[10px] font-mono text-gray-400 bg-black/65 px-2 py-0.5 border border-white/15 max-w-full truncate">
                    {data.uuid}
                  </div>
                )}
              </div>

              <div className="flex flex-col justify-end items-center h-full">
                {renderSlot('inventory', -106, { label: 'Вторая рука', silhouette: '🛡️' })}
              </div>
            </div>

            {/* Main 27 Inventory Slots (9..35) */}
            <div className="grid grid-cols-9 gap-1">
              {Array.from({ length: 27 }, (_, i) => renderSlot('inventory', 9 + i))}
            </div>

            {/* Hotbar 9 Slots (0..8) */}
            <div className="mt-2.5 pt-2.5 border-t-[3px] border-[var(--mc-border-dark)] grid grid-cols-9 gap-1">
              {Array.from({ length: 9 }, (_, i) =>
                renderSlot('inventory', i, { isHotbar: true, hotbarNum: `${i + 1}` })
              )}
            </div>
          </div>

          {/* RIGHT: ENDER CHEST */}
          <div className="mc-panel-box ender-theme flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[#e9d5ff]">
                <span>🌌</span>
                <span>ЭНДЕР-СУНДУК (27)</span>
              </div>
              <span className="text-xs text-[var(--mc-text-muted)]">Общий сундук Края</span>
            </div>

            <div className="flex items-center gap-3 p-2.5 mb-3 bg-gradient-to-r from-purple-900/40 to-slate-900/70 border-2 border-[#4c1d95]">
              <svg className="mc-ender-eye" viewBox="0 0 16 16" shapeRendering="crispEdges">
                <rect x="4" y="1" width="8" height="14" fill="#064e3b" />
                <rect x="2" y="3" width="12" height="10" fill="#064e3b" />
                <rect x="1" y="5" width="14" height="6" fill="#047857" />
                <rect x="3" y="3" width="10" height="10" fill="#10b981" />
                <rect x="4" y="4" width="8" height="8" fill="#34d399" />
                <rect x="6" y="4" width="4" height="8" fill="#022c22" />
                <rect x="7" y="5" width="2" height="6" fill="#000000" />
                <rect x="5" y="4" width="2" height="2" fill="#d1fae5" />
                <rect x="10" y="9" width="2" height="2" fill="#a855f7" />
              </svg>
              <div>
                <div className="font-bold text-sm text-[#f3e8ff]">Синхронизация с измерением Края</div>
                <div className="text-xs text-[#c4b5fd]">
                  Перетаскивайте вещи напрямую между инвентарём и эндер-сундуком
                </div>
              </div>
            </div>

            <div className="grid grid-cols-9 gap-1">
              {Array.from({ length: 27 }, (_, i) => renderSlot('enderChest', i))}
            </div>

            <div className="mt-auto pt-3">
              <div className="p-3 bg-[var(--mc-panel-deep)] border-2 border-[var(--mc-outline)] text-[13px] text-[var(--mc-text-muted)] leading-snug">
                💡 <strong>Подсказка:</strong> Наведите на предмет, чтобы увидеть название на русском и удалить, или перетащите мышкой в любой слот инвентаря или эндер-сундука.
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Authentic Minecraft Tooltip */}
      {tooltip && (
        <div
          className="mc-tooltip"
          style={{
            left: Math.min(window.innerWidth - 290, tooltip.x + 16),
            top: Math.min(window.innerHeight - 120, tooltip.y + 16),
          }}
        >
          <div className="text-[15px] font-bold mb-0.5" style={{ color: getItemColor(tooltip.item.id) }}>
            {formatItemNameRu(tooltip.item.id)}
          </div>
          <div className="text-xs text-gray-400">
            Количество: ×{tooltip.item.count}
            {tooltip.label ? ` • ${tooltip.label}` : ''}
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};
