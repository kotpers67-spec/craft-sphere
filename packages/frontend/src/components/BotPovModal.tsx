import React, { useEffect, useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Lock,
  Unlock,
  Circle,
  Square,
  Play,
  Scissors,
  Save,
  Trash2,
  Crosshair,
  MousePointer,
  RotateCcw,
} from 'lucide-react';
import { api, getApiBase } from '../services/api';
import { useToast } from './Toast';

export interface BotPovBlock {
  dx: number;
  dy: number;
  dz: number;
  x: number;
  y: number;
  z: number;
  id: string;
}

export interface BotStateDto {
  id: string;
  username: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  dimension: string;
  locked: boolean;
  health?: number;
  food?: number;
  level?: number;
  playingMacroId?: string | null;
}

export interface BotMacroEvent {
  t: number;
  kind: 'keyDown' | 'keyUp' | 'mouseMove' | 'mouseDown' | 'mouseUp' | 'look';
  code?: string;
  button?: 'left' | 'right' | 'middle';
  dx?: number;
  dy?: number;
  yaw?: number;
  pitch?: number;
}

export interface BotMacro {
  id: string;
  name: string;
  botId?: string;
  createdAt: string;
  updatedAt: string;
  durationMs: number;
  events: BotMacroEvent[];
}

interface BotPovModalProps {
  botId: string | null;
  onClose: () => void;
}

const BLOCK_PALETTE: Record<string, { top: string; side: string; bottom: string; label: string }> = {
  'minecraft:grass_block': { top: '#4ade80', side: '#78350f', bottom: '#57361c', label: 'Дёрн' },
  'minecraft:farmland': { top: '#713f12', side: '#451a03', bottom: '#451a03', label: 'Грядка' },
  'minecraft:wheat': { top: '#facc15', side: '#eab308', bottom: '#ca8a04', label: 'Пшеница' },
  'minecraft:water': { top: '#38bdf8', side: '#0284c7', bottom: '#0369a1', label: 'Вода' },
  'minecraft:stone': { top: '#78716c', side: '#57534e', bottom: '#44403c', label: 'Камень' },
  'minecraft:chest': { top: '#d97706', side: '#92400e', bottom: '#78350f', label: 'Сундук' },
  'minecraft:oak_log': { top: '#a16207', side: '#713f12', bottom: '#a16207', label: 'Бревно' },
  'minecraft:oak_leaves': { top: '#22c55e', side: '#15803d', bottom: '#14532d', label: 'Листва' },
  'minecraft:netherrack': { top: '#991b1b', side: '#7f1d1d', bottom: '#450a0a', label: 'Незерак' },
  'minecraft:end_stone': { top: '#fef08a', side: '#eab308', bottom: '#ca8a04', label: 'Эндерняк' },
  'minecraft:cobblestone': { top: '#6b7280', side: '#4b5563', bottom: '#374151', label: 'Булыжник' },
};

const HOTBAR_ITEMS = [
  { id: 'minecraft:diamond_hoe', name: 'Алмазная мотыга', color: '#38bdf8', short: 'МТ' },
  { id: 'minecraft:diamond_sword', name: 'Алмазный меч', color: '#38bdf8', short: 'МЧ' },
  { id: 'minecraft:diamond_pickaxe', name: 'Алмазная кирка', color: '#38bdf8', short: 'КР' },
  { id: 'minecraft:wheat_seeds', name: 'Семена пшеницы', color: '#4ade80', short: 'СМ' },
  { id: 'minecraft:bone_meal', name: 'Костная мука', color: '#f8fafc', short: 'КМ' },
  { id: 'minecraft:cobblestone', name: 'Булыжник', color: '#9ca3af', short: 'БЛ' },
  { id: 'minecraft:oak_planks', name: 'Доски', color: '#d97706', short: 'ДС' },
  { id: 'minecraft:water_bucket', name: 'Ведро воды', color: '#60a5fa', short: 'ВД' },
  { id: 'minecraft:cooked_beef', name: 'Стейк', color: '#ef4444', short: 'ЕД' },
];

// 6 граней единичного куба [0..1]^3
const CUBE_FACES: Array<{
  verts: [number, number, number][];
  normal: [number, number, number];
  role: 'top' | 'bottom' | 'side';
  shade: number;
}> = [
  { verts: [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], normal: [0, 1, 0], role: 'top', shade: 1.0 },
  { verts: [[0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0]], normal: [0, -1, 0], role: 'bottom', shade: 0.55 },
  { verts: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], normal: [0, 0, 1], role: 'side', shade: 0.85 },
  { verts: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], normal: [0, 0, -1], role: 'side', shade: 0.8 },
  { verts: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], normal: [1, 0, 0], role: 'side', shade: 0.72 },
  { verts: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], normal: [-1, 0, 0], role: 'side', shade: 0.68 },
];

function shadeColor(hex: string, factor: number): string {
  const c = hex.replace('#', '');
  const r = Math.min(255, Math.round(parseInt(c.slice(0, 2), 16) * factor));
  const g = Math.min(255, Math.round(parseInt(c.slice(2, 4), 16) * factor));
  const b = Math.min(255, Math.round(parseInt(c.slice(4, 6), 16) * factor));
  return `rgb(${r},${g},${b})`;
}

export const BotPovModal: React.FC<BotPovModalProps> = ({ botId, onClose }) => {
  const toast = useToast();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [botState, setBotState] = useState<BotStateDto | null>(null);
  const [blocks, setBlocks] = useState<BotPovBlock[]>([]);
  const [worldLoaded, setWorldLoaded] = useState<boolean>(true);
  const [povMessage, setPovMessage] = useState<string | null>(null);
  const [brokenKeys, setBrokenKeys] = useState<Set<string>>(new Set());
  const [placedBlocks, setPlacedBlocks] = useState<Map<string, string>>(new Map());
  const [macros, setMacros] = useState<BotMacro[]>([]);
  const [selectedMacroId, setSelectedMacroId] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState(0);
  const [pointerLocked, setPointerLocked] = useState(false);

  // Анимация руки и ходьбы
  const swingUntilRef = useRef<number>(0);
  const walkPhaseRef = useRef<number>(0);
  const targetBlockRef = useRef<BotPovBlock | null>(null);

  // Запись
  const [countdown, setCountdown] = useState<number | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordName, setRecordName] = useState('Макрос бота');
  const recordStartRef = useRef<number>(0);
  const recordedEventsRef = useRef<BotMacroEvent[]>([]);
  const [recordedCount, setRecordedCount] = useState(0);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const povInFlightRef = useRef<boolean>(false);

  // Воспроизведение и видео-таймлайн
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [playheadMs, setPlayheadMs] = useState(0);
  const [trimStartMs, setTrimStartMs] = useState(0);
  const [trimEndMs, setTrimEndMs] = useState(0);
  const [hudKeys, setHudKeys] = useState<Record<string, boolean>>({});
  const [hudMouse, setHudMouse] = useState<{ left: boolean; right: boolean; dx: number; dy: number }>({
    left: false,
    right: false,
    dx: 0,
    dy: 0,
  });

  const activeKeysRef = useRef<Record<string, boolean>>({});
  const draggingLookRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  const selectedMacro = macros.find((m) => m.id === selectedMacroId) || null;

  // Reset local block edits and countdown when botId changes or unmounts
  useEffect(() => {
    setBrokenKeys(new Set());
    setPlacedBlocks(new Map());
    setIsRecording(false);
    setCountdown(null);
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    return () => {
      if (countdownTimerRef.current) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
    };
  }, [botId]);

  const fetchPov = useCallback(async () => {
    if (!botId || povInFlightRef.current) return;
    povInFlightRef.current = true;
    try {
      const res = await api.authFetch(`${getApiBase()}/bots/${encodeURIComponent(botId)}/pov`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        setBotState(data.state);
        setBlocks(data.blocks || []);
        setWorldLoaded(data.worldLoaded !== false);
        setPovMessage(typeof data.message === 'string' && data.message ? data.message : null);
      }
    } catch {
      // ignore poll error
    } finally {
      povInFlightRef.current = false;
    }
  }, [botId]);

  const fetchMacros = useCallback(async () => {
    try {
      const res = await api.authFetch(`${getApiBase()}/bots/macros`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && Array.isArray(data.macros)) {
        setMacros(data.macros);
        setSelectedMacroId((prev) => {
          if (prev && data.macros.some((m: BotMacro) => m.id === prev)) return prev;
          if (data.macros.length > 0) {
            setTrimStartMs(0);
            setTrimEndMs(data.macros[0].durationMs);
            return data.macros[0].id;
          }
          return null;
        });
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!botId) return;
    fetchPov();
    const timer = setInterval(fetchPov, 250);
    return () => clearInterval(timer);
  }, [botId, fetchPov]);

  useEffect(() => {
    if (!botId) return;
    fetchMacros();
  }, [botId, fetchMacros]);

  useEffect(() => {
    const onPlChange = () => {
      setPointerLocked(document.pointerLockElement === canvasRef.current);
    };
    document.addEventListener('pointerlockchange', onPlChange);
    return () => document.removeEventListener('pointerlockchange', onPlChange);
  }, []);

  useEffect(() => {
    if (selectedMacro) {
      setPlayheadMs(0);
      setTrimStartMs(0);
      setTrimEndMs(selectedMacro.durationMs);
    }
  }, [selectedMacroId]);

  const sendControl = useCallback(
    async (payload: {
      keys?: Record<string, boolean>;
      deltaYaw?: number;
      deltaPitch?: number;
      action?: 'attack' | 'use' | 'none';
    }) => {
      if (!botId) return;
      try {
        const res = await api.authFetch(`${getApiBase()}/bots/${encodeURIComponent(botId)}/control`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data.success && data.bot) {
          setBotState(data.bot);
        }
      } catch {
        // ignore
      }
    },
    [botId]
  );

  // Постоянный тик движения, пока зажаты клавиши WASD (плавная ходьба как в Minecraft)
  useEffect(() => {
    if (!botId) return;
    const moveTick = setInterval(() => {
      const k = activeKeysRef.current;
      const moving =
        k['KeyW'] || k['KeyS'] || k['KeyA'] || k['KeyD'] || k['ArrowUp'] || k['ArrowDown'] || k['Space'];
      if (!moving) return;
      walkPhaseRef.current += 0.38;
      sendControl({
        keys: {
          forward: Boolean(k['KeyW'] || k['ArrowUp']),
          back: Boolean(k['KeyS'] || k['ArrowDown']),
          left: Boolean(k['KeyA'] || k['ArrowLeft']),
          right: Boolean(k['KeyD'] || k['ArrowRight']),
          jump: Boolean(k['Space']),
          sneak: Boolean(k['ShiftLeft']),
          sprint: Boolean(k['ControlLeft']),
        },
      });
    }, 90);
    return () => clearInterval(moveTick);
  }, [botId, sendControl]);

  // Клавиатура: WASD + 1-9 выбор слота хотбара + запись
  useEffect(() => {
    if (!botId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      const code = e.code;
      if (e.key >= '1' && e.key <= '9') {
        setSelectedSlot(Number(e.key) - 1);
      }
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ControlLeft'].includes(code)) {
        e.preventDefault();
      }
      if (activeKeysRef.current[code]) return;
      activeKeysRef.current[code] = true;
      setHudKeys({ ...activeKeysRef.current });

      if (isRecording) {
        recordedEventsRef.current.push({
          t: Date.now() - recordStartRef.current,
          kind: 'keyDown',
          code,
        });
        setRecordedCount(recordedEventsRef.current.length);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const code = e.code;
      if (!activeKeysRef.current[code]) return;
      activeKeysRef.current[code] = false;
      setHudKeys({ ...activeKeysRef.current });

      if (isRecording) {
        recordedEventsRef.current.push({
          t: Date.now() - recordStartRef.current,
          kind: 'keyUp',
          code,
        });
        setRecordedCount(recordedEventsRef.current.length);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [botId, isRecording]);

  // Полноценный 3D-рендер кубов (6 граней) от первого лица
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !botState) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;

    // 1. Небо + солнце/облака
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    if (botState.dimension === 'the_nether') {
      skyGrad.addColorStop(0, '#450a0a');
      skyGrad.addColorStop(1, '#1c0505');
    } else if (botState.dimension === 'the_end') {
      skyGrad.addColorStop(0, '#090414');
      skyGrad.addColorStop(1, '#180c2e');
    } else {
      skyGrad.addColorStop(0, '#38bdf8');
      skyGrad.addColorStop(0.52, '#7dd3fc');
      skyGrad.addColorStop(1, '#bae6fd');
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);

    // Солнце / Луна
    const yawRad = (botState.yaw * Math.PI) / 180;
    const pitchRad = (botState.pitch * Math.PI) / 180;
    const sunX = W / 2 - Math.sin(yawRad - 0.6) * 280;
    const sunY = H / 2 - 140 - Math.sin(pitchRad) * 220;
    if (botState.dimension === 'overworld') {
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(sunX - 18, sunY - 18, 36, 36);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(sunX + 90, sunY + 12, 84, 14);
      ctx.fillRect(sunX - 160, sunY + 30, 68, 12);
    }

    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const cosP = Math.cos(pitchRad);
    const sinP = Math.sin(pitchRad);
    const fov = 420;
    const isSneak = Boolean(activeKeysRef.current['ShiftLeft']);
    const bobOffset =
      Math.sin(walkPhaseRef.current) *
      (activeKeysRef.current['KeyW'] || activeKeysRef.current['KeyS'] ? 0.05 : 0);
    const eyeY = botState.y + (isSneak ? 1.32 : 1.62) + bobOffset;

    const projectVertex = (vx: number, vy: number, vz: number) => {
      const rx = vx - botState.x;
      const ry = vy - eyeY;
      const rz = vz - botState.z;
      const x1 = rx * cosY + rz * sinY;
      const z1 = -rx * sinY + rz * cosY;
      const y2 = ry * cosP - z1 * sinP;
      const z2 = ry * sinP + z1 * cosP;
      if (z2 <= 0.15) return null;
      return {
        sx: W / 2 + (x1 * fov) / z2,
        sy: H / 2 - (y2 * fov) / z2,
        z: z2,
      };
    };

    // Объединяем серверные блоки + локально поставленные - сломанные
    const worldMap = new Map<string, BotPovBlock>();
    for (const b of blocks) {
      const key = `${b.x},${b.y},${b.z}`;
      if (!brokenKeys.has(key)) worldMap.set(key, b);
    }
    placedBlocks.forEach((id, key) => {
      const [x, y, z] = key.split(',').map(Number);
      worldMap.set(key, {
        x,
        y,
        z,
        dx: x - Math.floor(botState.x),
        dy: y - Math.floor(botState.y),
        dz: z - Math.floor(botState.z),
        id,
      });
    });

    interface Quad {
      pts: { sx: number; sy: number }[];
      depth: number;
      fill: string;
      block: BotPovBlock;
      distCenter: number;
    }

    const quads: Quad[] = [];
    let bestTarget: { block: BotPovBlock; dist: number } | null = null;

    worldMap.forEach((b) => {
      const pal = BLOCK_PALETTE[b.id] || { top: '#64748b', side: '#475569', bottom: '#334155', label: b.id };
      const distCenter = Math.hypot(b.x + 0.5 - botState.x, b.y + 0.5 - eyeY, b.z + 0.5 - botState.z);
      if (distCenter > 9.5) return;

      for (const face of CUBE_FACES) {
        // Backface culling: вектор от центра грани к камере должен смотреть вдоль нормали
        const fcx = b.x + 0.5 + face.normal[0] * 0.5;
        const fcy = b.y + 0.5 + face.normal[1] * 0.5;
        const fcz = b.z + 0.5 + face.normal[2] * 0.5;
        const dot =
          (botState.x - fcx) * face.normal[0] +
          (eyeY - fcy) * face.normal[1] +
          (botState.z - fcz) * face.normal[2];
        if (dot <= 0) continue;

        const pts: { sx: number; sy: number }[] = [];
        let zSum = 0;
        let valid = true;
        for (const [ox, oy, oz] of face.verts) {
          const p = projectVertex(b.x + ox, b.y + oy, b.z + oz);
          if (!p) {
            valid = false;
            break;
          }
          pts.push({ sx: p.sx, sy: p.sy });
          zSum += p.z;
        }
        if (!valid) continue;

        const avgZ = zSum / 4;
        const baseColor = face.role === 'top' ? pal.top : face.role === 'bottom' ? pal.bottom : pal.side;
        const fog = Math.max(0.35, 1 - avgZ / 13);
        quads.push({
          pts,
          depth: avgZ,
          fill: shadeColor(baseColor, face.shade * fog),
          block: b,
          distCenter,
        });

        // Проверка попадания центра экрана (прицела) в грань блока в радиусе 4.5 блоков
        if (distCenter <= 4.5) {
          const minX = Math.min(...pts.map((p) => p.sx));
          const maxX = Math.max(...pts.map((p) => p.sx));
          const minY = Math.min(...pts.map((p) => p.sy));
          const maxY = Math.max(...pts.map((p) => p.sy));
          if (W / 2 >= minX && W / 2 <= maxX && H / 2 >= minY && H / 2 <= maxY) {
            if (!bestTarget || avgZ < bestTarget.dist) {
              bestTarget = { block: b, dist: avgZ };
            }
          }
        }
      }
    });

    targetBlockRef.current = bestTarget ? (bestTarget as { block: BotPovBlock; dist: number }).block : null;

    // Painter's algorithm (дальние грани первыми)
    quads.sort((a, b) => b.depth - a.depth);
    for (const q of quads) {
      ctx.beginPath();
      ctx.moveTo(q.pts[0].sx, q.pts[0].sy);
      ctx.lineTo(q.pts[1].sx, q.pts[1].sy);
      ctx.lineTo(q.pts[2].sx, q.pts[2].sy);
      ctx.lineTo(q.pts[3].sx, q.pts[3].sy);
      ctx.closePath();
      ctx.fillStyle = q.fill;
      ctx.fill();

      const isTarget =
        targetBlockRef.current &&
        q.block.x === targetBlockRef.current.x &&
        q.block.y === targetBlockRef.current.y &&
        q.block.z === targetBlockRef.current.z;

      ctx.strokeStyle = isTarget ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.28)';
      ctx.lineWidth = isTarget ? 1.8 : 0.8;
      ctx.stroke();
    }

    // 2. Рука / предмет от первого лица справа внизу
    const swingLeft = Math.max(0, swingUntilRef.current - Date.now());
    const swingAngle = swingLeft > 0 ? Math.sin((swingLeft / 220) * Math.PI) * -0.65 : 0;
    const itemColor = HOTBAR_ITEMS[selectedSlot]?.color || '#38bdf8';
    ctx.save();
    ctx.translate(W - 95, H - 20 + Math.abs(bobOffset) * 140);
    ctx.rotate(-0.35 + swingAngle);
    // Рука
    ctx.fillStyle = '#c6906b';
    ctx.fillRect(-18, -56, 32, 76);
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2;
    ctx.strokeRect(-18, -56, 32, 76);
    // Предмет в руке
    ctx.fillStyle = itemColor;
    ctx.fillRect(-12, -92, 16, 42);
    ctx.fillRect(-24, -98, 36, 12);
    ctx.strokeRect(-12, -92, 16, 42);
    ctx.restore();

    // 3. Прицел в центре
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 9, H / 2);
    ctx.lineTo(W / 2 + 9, H / 2);
    ctx.moveTo(W / 2, H / 2 - 9);
    ctx.lineTo(W / 2, H / 2 + 9);
    ctx.stroke();

    // Название блока под прицелом сверху-слева
    if (targetBlockRef.current) {
      const pal = BLOCK_PALETTE[targetBlockRef.current.id];
      const lbl = pal ? pal.label : targetBlockRef.current.id.replace(/^minecraft:/, '');
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(10, 10, 180, 24);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(`Блок: ${lbl}`, 18, 26);
    }

    // 4. Миникарта сверху-справа
    const mapSize = 86;
    const mapX = W - mapSize - 12;
    const mapY = 12;
    ctx.fillStyle = 'rgba(10, 12, 16, 0.78)';
    ctx.fillRect(mapX, mapY, mapSize, mapSize);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.strokeRect(mapX, mapY, mapSize, mapSize);
    worldMap.forEach((b) => {
      if (b.dy !== -1 && b.dy !== 0) return;
      const col = BLOCK_PALETTE[b.id]?.top || '#64748b';
      const px = mapX + mapSize / 2 + b.dx * 6;
      const py = mapY + mapSize / 2 + b.dz * 6;
      ctx.fillStyle = col;
      ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
    });
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(mapX + mapSize / 2, mapY + mapSize / 2, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(mapX + mapSize / 2, mapY + mapSize / 2);
    ctx.lineTo(
      mapX + mapSize / 2 - Math.sin(yawRad) * 12,
      mapY + mapSize / 2 + Math.cos(yawRad) * 12
    );
    ctx.stroke();
  }, [botState, blocks, brokenKeys, placedBlocks, selectedSlot]);

  const handleBreakOrUse = useCallback(
    (btn: 'left' | 'right') => {
      swingUntilRef.current = Date.now() + 220;
      const tgt = targetBlockRef.current;
      if (btn === 'left') {
        if (tgt) {
          const k = `${tgt.x},${tgt.y},${tgt.z}`;
          setBrokenKeys((prev) => new Set(prev).add(k));
        }
        sendControl({ action: 'attack' });
      } else {
        if (tgt) {
          const k = `${tgt.x},${tgt.y + 1},${tgt.z}`;
          const held = HOTBAR_ITEMS[selectedSlot]?.id || 'minecraft:cobblestone';
          const blockId = held.includes('cobblestone') ? 'minecraft:cobblestone' : 'minecraft:wheat';
          setPlacedBlocks((prev) => new Map(prev).set(k, blockId));
        }
        sendControl({ action: 'use' });
      }
    },
    [selectedSlot, sendControl]
  );

  // Перемотка и предпросмотр таймлайна (HUD нажатий клавиш и мыши)
  const syncHudAtTime = useCallback(
    (ms: number) => {
      if (!selectedMacro) return;
      const keys: Record<string, boolean> = {};
      let left = false;
      let right = false;
      let dx = 0;
      let dy = 0;

      for (const ev of selectedMacro.events) {
        if (ev.t > ms) break;
        if (ev.kind === 'keyDown' && ev.code) keys[ev.code] = true;
        if (ev.kind === 'keyUp' && ev.code) keys[ev.code] = false;
        if (ev.kind === 'mouseDown') {
          if (ev.button === 'left') left = true;
          if (ev.button === 'right') right = true;
        }
        if (ev.kind === 'mouseUp') {
          if (ev.button === 'left') left = false;
          if (ev.button === 'right') right = false;
        }
        if (ev.kind === 'mouseMove') {
          dx = ev.dx || 0;
          dy = ev.dy || 0;
        }
      }
      setHudKeys(keys);
      setHudMouse({ left, right, dx, dy });
    },
    [selectedMacro]
  );

  useEffect(() => {
    if (!isPlayingPreview || !selectedMacro) return;
    const startAt = performance.now();
    const initialMs = playheadMs >= trimEndMs ? trimStartMs : playheadMs;

    const timer = setInterval(() => {
      const elapsed = performance.now() - startAt;
      const nextMs = initialMs + elapsed;
      if (nextMs >= trimEndMs) {
        setPlayheadMs(trimEndMs);
        syncHudAtTime(trimEndMs);
        setIsPlayingPreview(false);
        return;
      }
      setPlayheadMs(nextMs);
      syncHudAtTime(nextMs);
    }, 33);

    return () => clearInterval(timer);
  }, [isPlayingPreview, selectedMacro, trimStartMs, trimEndMs, syncHudAtTime]);

  const handleToggleLock = async () => {
    if (!botId || !botState) return;
    try {
      const res = await api.authFetch(`${getApiBase()}/bots/${encodeURIComponent(botId)}/lock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          locked: !botState.locked,
          x: botState.x,
          y: botState.y,
          z: botState.z,
          yaw: botState.yaw,
          pitch: botState.pitch,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.bot) {
        setBotState(data.bot);
        toast.success(
          data.bot.locked ? 'Позиция зафиксирована' : 'Фиксация снята',
          data.bot.locked
            ? `Бот удерживается на [${data.bot.x}, ${data.bot.y}, ${data.bot.z}]`
            : 'Бот снова может свободно перемещаться'
        );
      } else {
        toast.error('Ошибка', data.message || 'Не удалось изменить фиксацию бота');
      }
    } catch {
      toast.error('Ошибка', 'Не удалось изменить фиксацию бота');
    }
  };

  const handleStartRecord = () => {
    if (isRecording || countdown !== null) return;
    setCountdown(3);
    let left = 3;
    if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
    countdownTimerRef.current = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        if (countdownTimerRef.current) {
          clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        setCountdown(null);
        recordedEventsRef.current = [];
        setRecordedCount(0);
        recordStartRef.current = Date.now();
        setIsRecording(true);
        toast.info('Запись началась', 'Управляйте ботом клавишами WASD и мышью');
      } else {
        setCountdown(left);
      }
    }, 1000);
  };

  const handleSaveRecord = async () => {
    if (!isRecording) return;
    setIsRecording(false);
    const durationMs = Math.max(500, Date.now() - recordStartRef.current);
    try {
      const res = await api.authFetch(`${getApiBase()}/bots/macros`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: recordName.trim() || `Сценарий ${macros.length + 1}`,
          botId: botId || undefined,
          durationMs,
          events: recordedEventsRef.current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.macro) {
        toast.success('Запись сохранена', `Событий: ${data.macro.events.length}`);
        await fetchMacros();
        setSelectedMacroId(data.macro.id);
      } else {
        toast.error('Ошибка', data.message || 'Не удалось сохранить запись');
      }
    } catch {
      toast.error('Ошибка', 'Не удалось сохранить запись');
    }
  };

  const handlePlayMacroOnBot = async () => {
    if (!botId || !selectedMacro) return;
    try {
      const res = await api.authFetch(
        `${getApiBase()}/bots/${encodeURIComponent(botId)}/macros/${encodeURIComponent(selectedMacro.id)}/play`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ startMs: trimStartMs, endMs: trimEndMs, loop: false }),
        }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error('Ошибка воспроизведения', data.message || `HTTP ${res.status}`);
        return;
      }
      setIsPlayingPreview(true);
    } catch {
      toast.error('Ошибка воспроизведения', 'Не удалось отправить макрос боту');
    }
  };

  const handleStopMacroOnBot = async () => {
    setIsPlayingPreview(false);
    if (!botId) return;
    try {
      await api.authFetch(`${getApiBase()}/bots/${encodeURIComponent(botId)}/macros/stop`, {
        method: 'POST',
      });
    } catch {
      // ignore
    }
  };

  const handleApplyTrim = async () => {
    if (!selectedMacro) return;
    const newStart = Math.max(0, Math.min(trimStartMs, selectedMacro.durationMs));
    const newEnd = Math.max(newStart + 100, Math.min(trimEndMs, selectedMacro.durationMs));
    const trimmedEvents = selectedMacro.events
      .filter((ev) => ev.t >= newStart && ev.t <= newEnd)
      .map((ev) => ({ ...ev, t: Math.max(0, ev.t - newStart) }));
    const newDuration = Math.max(100, newEnd - newStart);

    try {
      const res = await api.authFetch(`${getApiBase()}/bots/macros/${encodeURIComponent(selectedMacro.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationMs: newDuration, events: trimmedEvents }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.macro) {
        toast.success('Обрезка применена', `Новая длительность: ${(newDuration / 1000).toFixed(1)}с`);
        await fetchMacros();
        setPlayheadMs(0);
        setTrimStartMs(0);
        setTrimEndMs(newDuration);
      } else {
        toast.error('Ошибка обрезки', data.message || 'Не удалось обновить макрос');
      }
    } catch {
      toast.error('Ошибка обрезки', 'Сбой сети при сохранении');
    }
  };

  const handleCutMiddle = async () => {
    if (!selectedMacro) return;
    const cutA = Math.min(trimStartMs, trimEndMs);
    const cutB = Math.max(trimStartMs, trimEndMs);
    const cutLen = cutB - cutA;
    if (cutLen <= 50 || cutLen >= selectedMacro.durationMs - 100) {
      toast.warning('Укажите фрагмент', 'Сдвиньте ползунки начала и конца внутрь записи.');
      return;
    }

    const updatedEvents = selectedMacro.events
      .filter((ev) => ev.t < cutA || ev.t > cutB)
      .map((ev) => (ev.t > cutB ? { ...ev, t: ev.t - cutLen } : ev));
    const newDuration = Math.max(100, selectedMacro.durationMs - cutLen);

    try {
      const res = await api.authFetch(`${getApiBase()}/bots/macros/${encodeURIComponent(selectedMacro.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationMs: newDuration, events: updatedEvents }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.macro) {
        toast.success('Фрагмент вырезан', `Удалено ${(cutLen / 1000).toFixed(1)}с`);
        await fetchMacros();
        setPlayheadMs(0);
        setTrimStartMs(0);
        setTrimEndMs(newDuration);
      } else {
        toast.error('Ошибка редактирования', data.message || 'Не удалось вырезать фрагмент');
      }
    } catch {
      toast.error('Ошибка редактирования', 'Сбой сети при сохранении');
    }
  };

  if (!botId) return null;

  return createPortal(
    <div
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-sm flex items-start justify-center pt-[44px] px-3 pb-3 overflow-y-auto"
    >
      <div
        style={{
          WebkitAppRegion: 'no-drag',
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-medium)',
        } as React.CSSProperties}
        className="w-full max-w-6xl rounded-2xl border shadow-2xl p-4 my-auto max-h-[calc(100vh-56px)] overflow-y-auto space-y-4 text-[var(--text-primary)]"
      >
        {/* Шапка */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Crosshair className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold truncate">
                  Minecraft 3D-вид от лица бота: {botState?.username || botId}
                </h2>
                {botState?.locked && (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    Зафиксирован
                  </span>
                )}
              </div>
              <div className="text-xs font-mono text-[var(--text-muted)]">
                X: {botState?.x.toFixed(1) ?? '0.0'} • Y: {botState?.y.toFixed(1) ?? '64.0'} • Z:{' '}
                {botState?.z.toFixed(1) ?? '0.0'} • Поворот: {Math.round(botState?.yaw ?? 0)}° /{' '}
                {Math.round(botState?.pitch ?? 0)}°
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleLock}
              className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
                botState?.locked
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300 hover:bg-amber-500/30'
                  : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25'
              }`}
            >
              {botState?.locked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              <span>{botState?.locked ? 'Снять фиксацию' : 'Зафиксировать позицию'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть экран бота"
              title="Закрыть"
              className="p-2 rounded-lg bg-[var(--bg-subtle)] hover:bg-rose-500/20 hover:text-rose-400 border border-[var(--border-subtle)] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 3D Minecraft экран + Управление */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 relative rounded-xl overflow-hidden border border-[var(--border-medium)] bg-black flex flex-col">
            <canvas
              ref={canvasRef}
              width={740}
              height={360}
              onClick={() => {
                if (!pointerLocked && canvasRef.current?.requestPointerLock) {
                  canvasRef.current.requestPointerLock();
                }
              }}
              onMouseDown={(e) => {
                draggingLookRef.current = true;
                lastPointerRef.current = { x: e.clientX, y: e.clientY };
                const btn = e.button === 2 ? 'right' : 'left';
                setHudMouse((m) => ({ ...m, [btn]: true }));
                handleBreakOrUse(btn);
                if (isRecording) {
                  recordedEventsRef.current.push({
                    t: Date.now() - recordStartRef.current,
                    kind: 'mouseDown',
                    button: btn,
                  });
                  setRecordedCount(recordedEventsRef.current.length);
                }
              }}
              onMouseUp={(e) => {
                draggingLookRef.current = false;
                lastPointerRef.current = null;
                const btn = e.button === 2 ? 'right' : 'left';
                setHudMouse((m) => ({ ...m, [btn]: false }));
                if (isRecording) {
                  recordedEventsRef.current.push({
                    t: Date.now() - recordStartRef.current,
                    kind: 'mouseUp',
                    button: btn,
                  });
                  setRecordedCount(recordedEventsRef.current.length);
                }
              }}
              onMouseMove={(e) => {
                let dx = 0;
                let dy = 0;
                if (pointerLocked) {
                  dx = e.movementX;
                  dy = e.movementY;
                } else if (draggingLookRef.current && lastPointerRef.current) {
                  dx = e.clientX - lastPointerRef.current.x;
                  dy = e.clientY - lastPointerRef.current.y;
                  lastPointerRef.current = { x: e.clientX, y: e.clientY };
                } else {
                  return;
                }
                if (dx === 0 && dy === 0) return;
                setHudMouse((m) => ({ ...m, dx, dy }));
                if (isRecording) {
                  recordedEventsRef.current.push({
                    t: Date.now() - recordStartRef.current,
                    kind: 'mouseMove',
                    dx,
                    dy,
                  });
                  setRecordedCount(recordedEventsRef.current.length);
                }
                sendControl({ deltaYaw: dx * 0.35, deltaPitch: dy * 0.28 });
              }}
              onContextMenu={(e) => e.preventDefault()}
              className="w-full h-[330px] object-cover cursor-crosshair block"
            />

            {/* Подсказка Pointer Lock */}
            <div className="dark-surface absolute top-2.5 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded bg-black/60 text-[10px] text-white/80 pointer-events-none text-center max-w-[90%] truncate">
              {!worldLoaded && povMessage
                ? povMessage
                : pointerLocked
                ? 'Режим обзора (Esc — освободить мышь, ЛКМ — сломать, ПКМ — поставить)'
                : 'Кликните по экрану для обзора мышью • WASD — ходьба • Space — прыжок'}
            </div>

            {/* Minecraft-хотбар снизу поверх 3D-экрана */}
            <div className="dark-surface absolute bottom-2 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 pointer-events-none">
              <div className="text-[10px] font-bold text-lime-400 drop-shadow">
                {typeof botState?.level === 'number' ? `Ур. ${botState.level} • ` : ''}HP {botState?.health ?? '—'}/20 • Голод {botState?.food ?? '—'}/20
              </div>
              <div className="flex gap-1 bg-black/75 p-1 border-2 border-[#3f4354] pointer-events-auto">
                {HOTBAR_ITEMS.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedSlot(idx)}
                    title={item.name}
                    className={`w-8 h-8 flex flex-col items-center justify-center text-[9px] font-bold border relative ${
                      selectedSlot === idx
                        ? 'border-white bg-white/20'
                        : 'border-[#1e2028] bg-[#1e2028]/90'
                    }`}
                    style={{ color: item.color }}
                  >
                    <span>{item.short}</span>
                    <span className="absolute top-0 left-0.5 text-[7px] text-white/40">{idx + 1}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Оверлей обратного отсчёта 3..2..1 */}
            {countdown !== null && (
              <div className="absolute inset-0 bg-black/65 flex flex-col items-center justify-center gap-2 z-20">
                <div className="text-6xl font-black text-amber-400 animate-pulse">{countdown}</div>
                <div className="text-xs text-white/80">Приготовьтесь играть за бота...</div>
              </div>
            )}

            {/* HUD нажатых клавиш и мыши */}
            <div className="absolute bottom-2 left-2 flex items-end gap-2 pointer-events-none">
              <div className="grid grid-cols-3 gap-0.5 bg-black/70 p-1 rounded border border-white/15 text-[9px] font-mono">
                <div />
                <div
                  className={`w-5 h-5 flex items-center justify-center rounded border ${
                    hudKeys['KeyW'] ? 'bg-emerald-500 text-black border-emerald-300 font-bold' : 'bg-white/5 text-white/60 border-white/15'
                  }`}
                >
                  W
                </div>
                <div />
                <div
                  className={`w-5 h-5 flex items-center justify-center rounded border ${
                    hudKeys['KeyA'] ? 'bg-emerald-500 text-black border-emerald-300 font-bold' : 'bg-white/5 text-white/60 border-white/15'
                  }`}
                >
                  A
                </div>
                <div
                  className={`w-5 h-5 flex items-center justify-center rounded border ${
                    hudKeys['KeyS'] ? 'bg-emerald-500 text-black border-emerald-300 font-bold' : 'bg-white/5 text-white/60 border-white/15'
                  }`}
                >
                  S
                </div>
                <div
                  className={`w-5 h-5 flex items-center justify-center rounded border ${
                    hudKeys['KeyD'] ? 'bg-emerald-500 text-black border-emerald-300 font-bold' : 'bg-white/5 text-white/60 border-white/15'
                  }`}
                >
                  D
                </div>
              </div>
              <div className="flex items-center gap-1 bg-black/70 px-2 py-1 rounded border border-white/15 text-[9px] font-mono">
                <MousePointer className="w-3 h-3 text-sky-400" />
                <span className={hudMouse.left ? 'text-amber-400 font-bold' : 'text-white/50'}>ЛКМ</span>
                <span className={hudMouse.right ? 'text-amber-400 font-bold' : 'text-white/50'}>ПКМ</span>
              </div>
            </div>
          </div>

          {/* Правая панель: ручное управление + запись */}
          <div className="p-3.5 rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] flex flex-col gap-3">
            <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Управление движением
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <div />
              <button
                type="button"
                onClick={() => sendControl({ keys: { forward: true } })}
                className="py-2 rounded bg-[var(--bg-subtle)] hover:bg-emerald-500/20 border border-[var(--border-subtle)] text-xs font-mono"
              >
                W ↑
              </button>
              <div />
              <button
                type="button"
                onClick={() => sendControl({ keys: { left: true } })}
                className="py-2 rounded bg-[var(--bg-subtle)] hover:bg-emerald-500/20 border border-[var(--border-subtle)] text-xs font-mono"
              >
                A ←
              </button>
              <button
                type="button"
                onClick={() => sendControl({ keys: { back: true } })}
                className="py-2 rounded bg-[var(--bg-subtle)] hover:bg-emerald-500/20 border border-[var(--border-subtle)] text-xs font-mono"
              >
                S ↓
              </button>
              <button
                type="button"
                onClick={() => sendControl({ keys: { right: true } })}
                className="py-2 rounded bg-[var(--bg-subtle)] hover:bg-emerald-500/20 border border-[var(--border-subtle)] text-xs font-mono"
              >
                D →
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => sendControl({ deltaYaw: -20 })}
                className="py-1.5 rounded bg-[var(--bg-subtle)] hover:bg-white/10 border border-[var(--border-subtle)] text-xs"
              >
                ↺ Поворот влево
              </button>
              <button
                type="button"
                onClick={() => sendControl({ deltaYaw: 20 })}
                className="py-1.5 rounded bg-[var(--bg-subtle)] hover:bg-white/10 border border-[var(--border-subtle)] text-xs"
              >
                ↻ Поворот вправо
              </button>
            </div>

            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Запись действий (макрос)
              </div>
              <input
                type="text"
                value={recordName}
                onChange={(e) => setRecordName(e.target.value)}
                placeholder="Название сценария"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[var(--bg-input)] border border-[var(--border-medium)] text-[var(--text-primary)]"
              />
              {!isRecording ? (
                <button
                  type="button"
                  disabled={countdown !== null}
                  onClick={handleStartRecord}
                  className="w-full py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Circle className="w-3.5 h-3.5 fill-current" />
                  <span>Записать (отсчёт 3 сек)</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSaveRecord}
                  className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 animate-pulse"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Сохранить запись ({recordedCount} событий)</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Видео-редактор таймлайна записей */}
        <div className="p-3.5 rounded-xl bg-[var(--bg-panel)] border border-[var(--border-subtle)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold flex items-center gap-2">
              <Scissors className="w-4 h-4 text-purple-400" />
              <span>Редактор записей действий (видео-таймлайн)</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {macros.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMacroId(m.id)}
                  className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                    selectedMacroId === m.id
                      ? 'bg-purple-600/25 border-purple-500 text-purple-200'
                      : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  {m.name} ({(m.durationMs / 1000).toFixed(1)}с)
                </button>
              ))}
            </div>
          </div>

          {selectedMacro ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] font-mono text-[var(--text-muted)]">
                  <span>Позиция: {(playheadMs / 1000).toFixed(2)}с</span>
                  <span>
                    Обрезка: {(trimStartMs / 1000).toFixed(2)}с — {(trimEndMs / 1000).toFixed(2)}с /{' '}
                    {(selectedMacro.durationMs / 1000).toFixed(2)}с
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(100, selectedMacro.durationMs)}
                  value={playheadMs}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setPlayheadMs(val);
                    syncHudAtTime(val);
                  }}
                  className="w-full accent-emerald-500 cursor-pointer"
                />
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[10px] font-mono text-[var(--text-muted)]">
                      Начало фрагмента ({(trimStartMs / 1000).toFixed(1)}с)
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(100, selectedMacro.durationMs)}
                      value={trimStartMs}
                      onChange={(e) => setTrimStartMs(Math.min(Number(e.target.value), trimEndMs - 50))}
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-[var(--text-muted)]">
                      Конец фрагмента ({(trimEndMs / 1000).toFixed(1)}с)
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(100, selectedMacro.durationMs)}
                      value={trimEndMs}
                      onChange={(e) => setTrimEndMs(Math.max(Number(e.target.value), trimStartMs + 50))}
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    isPlayingPreview ? handleStopMacroOnBot() : handlePlayMacroOnBot()
                  }
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{isPlayingPreview ? 'Пауза' : 'Воспроизвести'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlayingPreview(false);
                    setPlayheadMs(0);
                    syncHudAtTime(0);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[var(--bg-subtle)] hover:bg-white/10 border border-[var(--border-subtle)] text-xs flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>В начало</span>
                </button>
                <button
                  type="button"
                  onClick={handleApplyTrim}
                  className="px-3 py-1.5 rounded-lg bg-amber-600/25 hover:bg-amber-600/40 border border-amber-500/40 text-amber-300 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Оставить выделенное</span>
                </button>
                <button
                  type="button"
                  onClick={handleCutMiddle}
                  className="px-3 py-1.5 rounded-lg bg-purple-600/25 hover:bg-purple-600/40 border border-purple-500/40 text-purple-300 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Вырезать фрагмент</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await api.authFetch(`${getApiBase()}/bots/macros/${encodeURIComponent(selectedMacro.id)}`, {
                        method: 'DELETE',
                      });
                      if (!res.ok) {
                        toast.error('Ошибка удаления', `HTTP ${res.status}`);
                        return;
                      }
                      setSelectedMacroId(null);
                      await fetchMacros();
                    } catch {
                      toast.error('Ошибка удаления', 'Не удалось удалить макрос');
                    }
                  }}
                  className="ml-auto px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-400 text-xs flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Удалить</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">
              Пока нет сохранённых записей. Нажмите «Записать (отсчёт 3 сек)», чтобы записать действия бота для фермы.
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
