import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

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

export class BotMacroStore {
  private readonly filePath: string;
  private macros: Map<string, BotMacro> = new Map();

  constructor(baseDir?: string) {
    const dir =
      baseDir ||
      (process.env.CRAFTSPHERE_DATA_DIR
        ? path.resolve(process.env.CRAFTSPHERE_DATA_DIR)
        : path.join(os.homedir(), '.craftsphere'));
    fs.mkdirSync(dir, { recursive: true });
    this.filePath = path.join(dir, 'bot-macros.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (Array.isArray(raw)) {
        for (const item of raw) {
          if (item && typeof item.id === 'string') {
            this.macros.set(item.id, item as BotMacro);
          }
        }
      }
    } catch (err) {
      console.error('[BotMacroStore] Ошибка загрузки макросов:', err);
    }
  }

  private save(): void {
    try {
      fs.writeFileSync(
        this.filePath,
        JSON.stringify(Array.from(this.macros.values()), null, 2),
        'utf8'
      );
    } catch (err) {
      console.error('[BotMacroStore] Ошибка сохранения макросов:', err);
    }
  }

  public list(): BotMacro[] {
    return Array.from(this.macros.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  public get(id: string): BotMacro | undefined {
    return this.macros.get(id);
  }

  public create(input: {
    name: string;
    botId?: string;
    durationMs: number;
    events: BotMacroEvent[];
  }): BotMacro {
    const now = new Date().toISOString();
    const id = `macro_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const events = Array.isArray(input.events)
      ? [...input.events].sort((a, b) => a.t - b.t)
      : [];
    const durationMs = Math.max(
      0,
      Number.isFinite(input.durationMs) ? input.durationMs : events[events.length - 1]?.t ?? 0
    );
    const macro: BotMacro = {
      id,
      name: input.name.trim() || `Запись ${this.macros.size + 1}`,
      botId: input.botId,
      createdAt: now,
      updatedAt: now,
      durationMs,
      events,
    };
    this.macros.set(id, macro);
    this.save();
    return macro;
  }

  public update(
    id: string,
    patch: { name?: string; durationMs?: number; events?: BotMacroEvent[] }
  ): BotMacro | undefined {
    const existing = this.macros.get(id);
    if (!existing) return undefined;

    if (typeof patch.name === 'string' && patch.name.trim()) {
      existing.name = patch.name.trim();
    }
    if (Array.isArray(patch.events)) {
      existing.events = [...patch.events].sort((a, b) => a.t - b.t);
    }
    if (typeof patch.durationMs === 'number' && Number.isFinite(patch.durationMs)) {
      existing.durationMs = Math.max(0, patch.durationMs);
    }
    existing.updatedAt = new Date().toISOString();
    this.macros.set(id, existing);
    this.save();
    return existing;
  }

  public remove(id: string): boolean {
    const ok = this.macros.delete(id);
    if (ok) this.save();
    return ok;
  }
}

export const botMacroStore = new BotMacroStore();
