import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { PlayerRecord } from '@craft-sphere/shared';
import type { ServerManager } from './server-manager.js';
import { NbtTagType, parseNbtFile, serializeNbtFile, type NbtRoot, type NbtValue } from './nbt-codec.js';

export interface InventoryItemDto {
  slot: number;
  id: string;
  count: number;
}

export interface PlayerEffectDto {
  id: string;
  amplifier: number;
  duration: number;
}

export interface PlayerInventorySnapshot {
  success: boolean;
  playerName: string;
  uuid: string;
  isOnline: boolean;
  hasDataFile: boolean;
  health: number;
  foodLevel: number;
  inventory: InventoryItemDto[];
  enderChest: InventoryItemDto[];
  effects: PlayerEffectDto[];
  message?: string;
}

export const MINECRAFT_USERNAME_REGEX = /^[a-zA-Z0-9_]{2,16}$/;
export const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const LEGACY_EFFECT_BY_ID: Record<number, string> = {
  1: 'speed',
  2: 'slowness',
  3: 'haste',
  4: 'mining_fatigue',
  5: 'strength',
  6: 'instant_health',
  7: 'instant_damage',
  8: 'jump_boost',
  9: 'nausea',
  10: 'regeneration',
  11: 'resistance',
  12: 'fire_resistance',
  13: 'water_breathing',
  14: 'invisibility',
  15: 'blindness',
  16: 'night_vision',
  17: 'hunger',
  18: 'weakness',
  19: 'poison',
  20: 'wither',
  21: 'health_boost',
  22: 'absorption',
  23: 'saturation',
  24: 'glowing',
  25: 'levitation',
  26: 'luck',
  27: 'unluck',
  28: 'slow_falling',
  29: 'conduit_power',
  30: 'dolphins_grace',
  31: 'bad_omen',
  32: 'hero_of_the_village',
  33: 'darkness',
};

const LEGACY_EFFECT_TO_ID: Record<string, number> = Object.fromEntries(
  Object.entries(LEGACY_EFFECT_BY_ID).map(([num, id]) => [id, Number(num)])
);

interface NormalizedEffectId {
  shortId: string;
  mcId: string | null;
  numId: number | null;
}

function normalizeEffectIdentifier(
  rawEffect?: string | { id?: string }
): NormalizedEffectId | null {
  const raw = (typeof rawEffect === 'string' ? rawEffect : rawEffect?.id || '').trim().toLowerCase();
  if (!raw) return null;
  const stripped = raw.replace(/^minecraft:/, '').replace(/[^a-z0-9_]/g, '');
  if (!stripped) return null;

  const effectNumMatch = stripped.match(/^(?:effect_)?(\d+)$/);
  if (effectNumMatch) {
    const numId = Number(effectNumMatch[1]);
    const mapped = LEGACY_EFFECT_BY_ID[numId] || null;
    return {
      shortId: `effect_${numId}`,
      mcId: mapped,
      numId: Number.isFinite(numId) ? numId : null,
    };
  }

  return {
    shortId: stripped,
    mcId: stripped,
    numId: LEGACY_EFFECT_TO_ID[stripped] ?? null,
  };
}

export class PlayerManager {
  private serverDir: string;
  private serverManager: ServerManager;

  constructor(serverDir: string, serverManager: ServerManager) {
    this.serverDir = serverDir;
    this.serverManager = serverManager;
  }

  public setServerDir(newDir: string): void {
    this.serverDir = path.resolve(newDir);
  }

  public getAllPlayersData() {
    const online = this.serverManager.getOnlinePlayers();
    const ops = this.getList('ops');
    const whitelist = this.getList('whitelist');
    const banned = this.getList('banned');

    const onlineNames = new Set(online.map((p) => p.name.toLowerCase()));
    const offlineMap = new Map<string, { name: string; uuid: string; op: boolean; whitelisted: boolean; banned: boolean }>();

    const registerKnown = (name: string, uuid: string) => {
      if (!name || !MINECRAFT_USERNAME_REGEX.test(name)) return;
      const key = name.toLowerCase();
      if (onlineNames.has(key)) return;
      if (!offlineMap.has(key)) {
        offlineMap.set(key, {
          name,
          uuid: uuid || '',
          op: ops.some((o) => o.name.toLowerCase() === key),
          whitelisted: whitelist.some((w) => w.name.toLowerCase() === key),
          banned: banned.some((b) => b.name.toLowerCase() === key),
        });
      }
    };

    try {
      const usercachePath = path.join(this.serverDir, 'usercache.json');
      if (fs.existsSync(usercachePath)) {
        const cache = JSON.parse(fs.readFileSync(usercachePath, 'utf8'));
        if (Array.isArray(cache)) {
          for (const entry of cache) {
            registerKnown(entry?.name, entry?.uuid);
          }
        }
      }
    } catch {}

    for (const p of ops) registerKnown(p.name, p.uuid);
    for (const p of whitelist) registerKnown(p.name, p.uuid);

    return {
      online,
      offline: Array.from(offlineMap.values()),
      ops,
      whitelist,
      banned,
    };
  }

  public getOfflinePlayerUUID(username: string): string {
    const md5Hex = crypto.createHash('md5').update(`OfflinePlayer:${username}`).digest('hex');
    const bytes = Buffer.from(md5Hex, 'hex');
    bytes[6] = (bytes[6] & 0x0f) | 0x30; // UUID version 3
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // IETF variant
    const modifiedHex = bytes.toString('hex');
    return [
      modifiedHex.substring(0, 8),
      modifiedHex.substring(8, 12),
      modifiedHex.substring(12, 16),
      modifiedHex.substring(16, 20),
      modifiedHex.substring(20, 32),
    ].join('-');
  }

  public async resolvePlayerUUID(name: string): Promise<string> {
    if (!name || !MINECRAFT_USERNAME_REGEX.test(name.trim())) {
      return this.getOfflinePlayerUUID(name || 'Player');
    }
    const cleanName = name.trim();

    try {
      const usercachePath = path.join(this.serverDir, 'usercache.json');
      if (fs.existsSync(usercachePath)) {
        const cacheContent = fs.readFileSync(usercachePath, 'utf8');
        const cache = JSON.parse(cacheContent) as Array<{ name: string; uuid: string }>;
        const found = cache.find((entry) => entry.name.toLowerCase() === cleanName.toLowerCase());
        if (found && found.uuid && UUID_REGEX.test(found.uuid)) {
          return found.uuid;
        }
      }
    } catch {}

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(cleanName)}`, {
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = (await res.json()) as { id: string; name: string };
        if (data.id && data.id.length === 32) {
          const raw = data.id;
          const formatted = `${raw.substring(0, 8)}-${raw.substring(8, 12)}-${raw.substring(12, 16)}-${raw.substring(16, 20)}-${raw.substring(20, 32)}`;
          if (UUID_REGEX.test(formatted)) {
            return formatted;
          }
        }
      }
    } catch {}

    return this.getOfflinePlayerUUID(cleanName);
  }

  private getFilePath(type: 'ops' | 'whitelist' | 'banned'): string {
    if (type === 'ops') return path.join(this.serverDir, 'ops.json');
    if (type === 'whitelist') return path.join(this.serverDir, 'whitelist.json');
    return path.join(this.serverDir, 'banned-players.json');
  }

  public getList(type: 'ops' | 'whitelist' | 'banned'): PlayerRecord[] {
    const filePath = this.getFilePath(type);
    if (!fs.existsSync(filePath)) return [];

    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const rawData = JSON.parse(content);
      if (!Array.isArray(rawData)) return [];

      return rawData.map((item: any) => ({
        uuid: item.uuid || '',
        name: item.name || '',
        level: item.level,
        bypassesPlayerLimit: item.bypassesPlayerLimit,
        created: item.created,
        source: item.source,
        expires: item.expires,
        reason: item.reason,
      }));
    } catch (err) {
      console.error(`[PlayerManager] Ошибка чтения ${filePath}:`, err);
      return [];
    }
  }

  public async addPlayer(type: 'ops' | 'whitelist' | 'banned', name: string): Promise<boolean> {
    const cleanName = name.trim();
    if (!cleanName || !MINECRAFT_USERNAME_REGEX.test(cleanName)) return false;

    const uuid = await this.resolvePlayerUUID(cleanName);
    if (!UUID_REGEX.test(uuid)) return false;

    const filePath = this.getFilePath(type);
    let list: any[] = [];

    if (fs.existsSync(filePath)) {
      try {
        list = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (!Array.isArray(list)) list = [];
      } catch {}
    }

    if (list.some((p) => p.name?.toLowerCase() === cleanName.toLowerCase())) {
      return true;
    }

    const newRecord: any = { uuid, name: cleanName };
    if (type === 'ops') {
      newRecord.level = 4;
      newRecord.bypassesPlayerLimit = false;
    } else if (type === 'banned') {
      newRecord.created = new Date().toISOString();
      newRecord.source = 'Server Admin';
      newRecord.expires = 'forever';
      newRecord.reason = 'Заблокирован администратором панели CraftSphere';
    }

    list.push(newRecord);
    fs.writeFileSync(filePath, JSON.stringify(list, null, 2), 'utf8');

    if (this.serverManager.getStatus() === 'online') {
      if (type === 'ops') this.serverManager.sendCommand(`op ${cleanName}`);
      else if (type === 'whitelist') this.serverManager.sendCommand(`whitelist add ${cleanName}`);
      else if (type === 'banned') this.serverManager.sendCommand(`ban ${cleanName} Заблокирован администратором`);
    }

    return true;
  }

  public async removePlayer(type: 'ops' | 'whitelist' | 'banned', name: string): Promise<boolean> {
    const cleanName = name.trim();
    if (!cleanName || !MINECRAFT_USERNAME_REGEX.test(cleanName)) return false;

    const filePath = this.getFilePath(type);
    if (!fs.existsSync(filePath)) return true;

    try {
      let list = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!Array.isArray(list)) return true;

      list = list.filter((p) => p.name?.toLowerCase() !== cleanName.toLowerCase());
      fs.writeFileSync(filePath, JSON.stringify(list, null, 2), 'utf8');

      if (this.serverManager.getStatus() === 'online') {
        if (type === 'ops') this.serverManager.sendCommand(`deop ${cleanName}`);
        else if (type === 'whitelist') this.serverManager.sendCommand(`whitelist remove ${cleanName}`);
        else if (type === 'banned') this.serverManager.sendCommand(`pardon ${cleanName}`);
      }

      return true;
    } catch {
      return false;
    }
  }

  public kickPlayer(name: string, reason?: string): boolean {
    const cleanName = name.trim();
    if (!cleanName || !MINECRAFT_USERNAME_REGEX.test(cleanName)) {
      return false;
    }
    const cleanReason = (reason || 'Отключен администратором')
      .replace(/[\x00-\x1F\x7F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 256) || 'Отключен администратором';

    return this.serverManager.sendCommand(`kick ${cleanName} ${cleanReason}`);
  }

  public async banPlayer(name: string, reason?: string): Promise<boolean> {
    const cleanName = name.trim();
    if (!cleanName || !MINECRAFT_USERNAME_REGEX.test(cleanName)) return false;

    const cleanReason = (reason || 'Заблокирован администратором')
      .replace(/[\x00-\x1F\x7F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 256);

    const addedToList = await this.addPlayer('banned', cleanName);
    this.serverManager.sendCommand(`ban ${cleanName} ${cleanReason}`);
    this.serverManager.sendCommand(`kick ${cleanName} ${cleanReason}`);

    return addedToList;
  }

  private getWorldFolderName(): string {
    const props = this.serverManager.readProperties();
    return props['level-name']?.trim() || 'world';
  }

  private getPlayerDataPath(uuid: string): string {
    return path.join(this.serverDir, this.getWorldFolderName(), 'playerdata', `${uuid}.dat`);
  }

  private isPlayerOnline(name: string): boolean {
    const lower = name.trim().toLowerCase();
    return (
      this.serverManager.getStatus() === 'online' &&
      this.serverManager.getOnlinePlayers().some((p) => p.name.toLowerCase() === lower)
    );
  }

  private async findPlayerDataFile(name: string): Promise<{ uuid: string; filePath: string }> {
    const cleanName = name.trim();
    const resolvedUuid = await this.resolvePlayerUUID(cleanName);
    const primaryPath = this.getPlayerDataPath(resolvedUuid);
    if (fs.existsSync(primaryPath)) {
      return { uuid: resolvedUuid, filePath: primaryPath };
    }
    const offlineUuid = this.getOfflinePlayerUUID(cleanName);
    const offlinePath = this.getPlayerDataPath(offlineUuid);
    if (fs.existsSync(offlinePath)) {
      return { uuid: offlineUuid, filePath: offlinePath };
    }
    return { uuid: resolvedUuid, filePath: primaryPath };
  }

  private extractItemsFromNbtList(listNode: NbtValue | undefined): InventoryItemDto[] {
    if (!listNode || listNode.type !== NbtTagType.List) return [];
    const items: InventoryItemDto[] = [];
    for (const entry of listNode.value) {
      if (entry.type !== NbtTagType.Compound) continue;
      const slotNode = entry.value['Slot'];
      const idNode = entry.value['id'];
      const countNode = entry.value['count'] || entry.value['Count'];
      const slot =
        slotNode && (slotNode.type === NbtTagType.Byte || slotNode.type === NbtTagType.Int)
          ? slotNode.value
          : -1;
      const id = idNode && idNode.type === NbtTagType.String ? idNode.value : '';
      const count =
        countNode && (countNode.type === NbtTagType.Byte || countNode.type === NbtTagType.Int)
          ? countNode.value
          : 1;
      if (slot >= -106 && id) {
        items.push({ slot, id, count });
      }
    }
    return items;
  }

  private extractEffectsFromNbt(root: Record<string, NbtValue>): PlayerEffectDto[] {
    const result: PlayerEffectDto[] = [];
    for (const key of ['active_effects', 'ActiveEffects'] as const) {
      const listNode = root[key];
      if (!listNode || listNode.type !== NbtTagType.List) continue;
      for (const entry of listNode.value) {
        if (entry.type !== NbtTagType.Compound) continue;
        const idNode = entry.value['id'] || entry.value['Id'];
        const ampNode = entry.value['amplifier'] || entry.value['Amplifier'];
        const durNode = entry.value['duration'] || entry.value['Duration'];
        const id = idNode
          ? idNode.type === NbtTagType.String
            ? idNode.value
            : idNode.type === NbtTagType.Byte || idNode.type === NbtTagType.Int
            ? `effect_${idNode.value}`
            : 'unknown'
          : 'unknown';
        const amplifier =
          ampNode && (ampNode.type === NbtTagType.Byte || ampNode.type === NbtTagType.Int)
            ? ampNode.value
            : 0;
        const duration =
          durNode && (durNode.type === NbtTagType.Int || durNode.type === NbtTagType.Byte)
            ? Math.round(durNode.value / 20)
            : 0;
        result.push({ id, amplifier, duration });
      }
    }
    return result;
  }

  public async getPlayerInventory(name: string): Promise<PlayerInventorySnapshot> {
    const cleanName = name.trim();
    const isOnline = this.isPlayerOnline(cleanName);
    const { uuid, filePath } = await this.findPlayerDataFile(cleanName);

    if (!fs.existsSync(filePath)) {
      return {
        success: true,
        playerName: cleanName,
        uuid,
        isOnline,
        hasDataFile: false,
        health: 20,
        foodLevel: 20,
        inventory: [],
        enderChest: [],
        effects: [],
        message: 'Файл playerdata ещё не создан (игрок не заходил в этот мир).',
      };
    }

    try {
      const nbt = parseNbtFile(fs.readFileSync(filePath));
      const healthNode = nbt.root['Health'];
      const foodNode = nbt.root['foodLevel'];
      const health =
        healthNode && (healthNode.type === NbtTagType.Float || healthNode.type === NbtTagType.Double)
          ? Math.round(healthNode.value * 10) / 10
          : 20;
      const foodLevel =
        foodNode && (foodNode.type === NbtTagType.Int || foodNode.type === NbtTagType.Byte)
          ? foodNode.value
          : 20;

      return {
        success: true,
        playerName: cleanName,
        uuid,
        isOnline,
        hasDataFile: true,
        health,
        foodLevel,
        inventory: this.extractItemsFromNbtList(nbt.root['Inventory']),
        enderChest: this.extractItemsFromNbtList(nbt.root['EnderItems']),
        effects: this.extractEffectsFromNbt(nbt.root),
      };
    } catch (err: any) {
      return {
        success: false,
        playerName: cleanName,
        uuid,
        isOnline,
        hasDataFile: true,
        health: 20,
        foodLevel: 20,
        inventory: [],
        enderChest: [],
        effects: [],
        message: `Ошибка чтения NBT playerdata: ${err?.message || err}`,
      };
    }
  }

  private getMcSlotName(container: 'inventory' | 'enderChest', slot: number): string | null {
    if (container === 'enderChest') {
      return slot >= 0 && slot <= 26 ? `enderchest.${slot}` : null;
    }
    if (slot >= 0 && slot <= 8) return `hotbar.${slot}`;
    if (slot >= 9 && slot <= 35) return `inventory.${slot - 9}`;
    if (slot === 100) return 'armor.feet';
    if (slot === 101) return 'armor.legs';
    if (slot === 102) return 'armor.chest';
    if (slot === 103) return 'armor.head';
    if (slot === -106) return 'weapon.offhand';
    return null;
  }

  private isValidSlot(container: 'inventory' | 'enderChest', slot: number): boolean {
    return Number.isInteger(slot) && this.getMcSlotName(container, slot) !== null;
  }

  private ensureList(nbt: NbtRoot, key: 'Inventory' | 'EnderItems'): NbtValue[] {
    const existing = nbt.root[key];
    if (existing && existing.type === NbtTagType.List) {
      existing.itemType = NbtTagType.Compound;
      if (existing.value.some((v) => v.type !== NbtTagType.Compound)) {
        existing.value = existing.value.filter((v) => v.type === NbtTagType.Compound);
      }
      return existing.value;
    }
    const created: NbtValue = { type: NbtTagType.List, itemType: NbtTagType.Compound, value: [] };
    nbt.root[key] = created;
    return created.value;
  }

  public async movePlayerItem(
    name: string,
    fromContainer: 'inventory' | 'enderChest',
    fromSlot: number,
    toContainer: 'inventory' | 'enderChest',
    toSlot: number
  ): Promise<{ success: boolean; message: string }> {
    const cleanName = name.trim();
    if (!MINECRAFT_USERNAME_REGEX.test(cleanName)) {
      return { success: false, message: 'Некорректный никнейм игрока.' };
    }
    if (!this.isValidSlot(fromContainer, fromSlot) || !this.isValidSlot(toContainer, toSlot)) {
      return { success: false, message: 'Некорректный слот.' };
    }
    if (this.isPlayerOnline(cleanName)) {
      return {
        success: false,
        message: 'Игрок сейчас в сети: перетаскивание в playerdata работает, когда игрок офлайн (иначе Minecraft перезапишет файл).',
      };
    }

    const { filePath } = await this.findPlayerDataFile(cleanName);
    if (!fs.existsSync(filePath)) {
      return { success: false, message: 'Файл playerdata игрока не найден.' };
    }

    try {
      const nbt = parseNbtFile(fs.readFileSync(filePath));
      const fromKey = fromContainer === 'inventory' ? 'Inventory' : 'EnderItems';
      const toKey = toContainer === 'inventory' ? 'Inventory' : 'EnderItems';
      const fromList = this.ensureList(nbt, fromKey);
      const toList = fromKey === toKey ? fromList : this.ensureList(nbt, toKey);

      const getSlot = (entry: NbtValue) =>
        entry.type === NbtTagType.Compound && entry.value['Slot'] &&
        (entry.value['Slot'].type === NbtTagType.Byte || entry.value['Slot'].type === NbtTagType.Int)
          ? entry.value['Slot'].value
          : -999;

      const fromIdx = fromList.findIndex((e) => getSlot(e) === fromSlot);
      if (fromIdx === -1) {
        return { success: false, message: 'В исходном слоте нет предмета.' };
      }

      if (fromContainer === toContainer && fromSlot === toSlot) {
        return { success: true, message: 'Предмет уже находится в этом слоте.' };
      }

      const toIdx = toList.findIndex((e) => getSlot(e) === toSlot);
      const fromItem = fromList[fromIdx];

      if (toIdx !== -1) {
        const toItem = toList[toIdx];
        if (fromItem.type === NbtTagType.Compound) {
          fromItem.value['Slot'] = { type: NbtTagType.Byte, value: toSlot };
        }
        if (toItem.type === NbtTagType.Compound) {
          toItem.value['Slot'] = { type: NbtTagType.Byte, value: fromSlot };
        }
        if (fromKey !== toKey) {
          fromList[fromIdx] = toItem;
          toList[toIdx] = fromItem;
        }
      } else {
        if (fromItem.type === NbtTagType.Compound) {
          fromItem.value['Slot'] = { type: NbtTagType.Byte, value: toSlot };
        }
        if (fromKey !== toKey) {
          fromList.splice(fromIdx, 1);
          toList.push(fromItem);
        }
      }

      fs.writeFileSync(filePath, serializeNbtFile(nbt, true));
      return { success: true, message: 'Предмет перемещён.' };
    } catch (err: any) {
      return { success: false, message: `Ошибка сохранения NBT: ${err?.message || err}` };
    }
  }

  public async deletePlayerItem(
    name: string,
    container: 'inventory' | 'enderChest',
    slot: number
  ): Promise<{ success: boolean; message: string }> {
    const cleanName = name.trim();
    if (!MINECRAFT_USERNAME_REGEX.test(cleanName)) {
      return { success: false, message: 'Некорректный никнейм игрока.' };
    }
    if (!this.isValidSlot(container, slot)) {
      return { success: false, message: 'Некорректный слот.' };
    }
    if (this.isPlayerOnline(cleanName)) {
      const mcSlot = this.getMcSlotName(container, slot);
      if (!mcSlot) return { success: false, message: 'Неизвестный слот.' };
      const ok = this.serverManager.sendCommand(`item replace entity ${cleanName} ${mcSlot} with air`);
      return {
        success: ok,
        message: ok ? `Слот ${mcSlot} очищен в игре.` : 'Не удалось отправить команду серверу.',
      };
    }

    const { filePath } = await this.findPlayerDataFile(cleanName);
    if (!fs.existsSync(filePath)) {
      return { success: false, message: 'Файл playerdata игрока не найден.' };
    }

    try {
      const nbt = parseNbtFile(fs.readFileSync(filePath));
      const key = container === 'inventory' ? 'Inventory' : 'EnderItems';
      const list = this.ensureList(nbt, key);
      const filtered = list.filter((entry) => {
        if (entry.type !== NbtTagType.Compound) return true;
        const s = entry.value['Slot'];
        const val = s && (s.type === NbtTagType.Byte || s.type === NbtTagType.Int) ? s.value : -999;
        return val !== slot;
      });
      nbt.root[key] = { type: NbtTagType.List, itemType: NbtTagType.Compound, value: filtered };
      fs.writeFileSync(filePath, serializeNbtFile(nbt, true));
      return { success: true, message: 'Предмет удалён из playerdata.' };
    } catch (err: any) {
      return { success: false, message: `Ошибка удаления предмета: ${err?.message || err}` };
    }
  }

  public async performPlayerAction(
    name: string,
    action: 'feed' | 'heal' | 'kill' | 'effect' | 'clear_effect',
    effect?: { id: string; duration?: number; amplifier?: number } | string
  ): Promise<{ success: boolean; message: string }> {
    const cleanName = name.trim();
    if (!MINECRAFT_USERNAME_REGEX.test(cleanName)) {
      return { success: false, message: 'Некорректный никнейм игрока.' };
    }

    if (this.isPlayerOnline(cleanName)) {
      if (action === 'feed') {
        this.serverManager.sendCommand(`effect give ${cleanName} minecraft:saturation 1 255 true`);
        return { success: true, message: `Игрок ${cleanName} накормлен.` };
      }
      if (action === 'heal') {
        this.serverManager.sendCommand(`effect give ${cleanName} minecraft:instant_health 1 10 true`);
        this.serverManager.sendCommand(`effect give ${cleanName} minecraft:saturation 1 255 true`);
        return { success: true, message: `Игрок ${cleanName} полностью исцелён.` };
      }
      if (action === 'kill') {
        this.serverManager.sendCommand(`kill ${cleanName}`);
        return { success: true, message: `Команда /kill отправлена для ${cleanName}.` };
      }
      if (action === 'effect') {
        const norm = normalizeEffectIdentifier(effect);
        const effObj = typeof effect === 'object' && effect ? effect : undefined;
        const mcEffect = norm?.mcId || norm?.shortId;
        if (!mcEffect || /^effect_\d+$/.test(mcEffect)) {
          return { success: false, message: 'Некорректный эффект.' };
        }
        const dur = Math.max(1, Math.min(1000000, Number(effObj?.duration) || 30));
        const amp = Math.max(0, Math.min(255, Number(effObj?.amplifier) || 0));
        this.serverManager.sendCommand(`effect give ${cleanName} minecraft:${mcEffect} ${dur} ${amp}`);
        return { success: true, message: `Эффект ${mcEffect} выдан игроку ${cleanName} на ${dur} сек.` };
      }
      if (action === 'clear_effect') {
        const norm = normalizeEffectIdentifier(effect);
        if (!norm) {
          return { success: false, message: 'Не указан эффект для снятия.' };
        }
        if (!norm.mcId || /^effect_\d+$/.test(norm.mcId)) {
          return { success: false, message: `Неизвестный ID эффекта: ${norm.shortId}.` };
        }
        const ok = this.serverManager.sendCommand(`effect clear ${cleanName} minecraft:${norm.mcId}`);
        return {
          success: ok,
          message: ok
            ? `Эффект ${norm.mcId} снят с игрока ${cleanName}.`
            : 'Не удалось отправить команду серверу.',
        };
      }
      return { success: false, message: 'Неизвестное действие.' };
    }

    // Офлайн-режим: изменяем NBT в world/playerdata/<uuid>.dat
    const { filePath } = await this.findPlayerDataFile(cleanName);
    if (!fs.existsSync(filePath)) {
      return { success: false, message: 'Игрок офлайн и файл playerdata не найден.' };
    }

    try {
      const nbt = parseNbtFile(fs.readFileSync(filePath));
      if (action === 'feed') {
        nbt.root['foodLevel'] = { type: NbtTagType.Int, value: 20 };
        nbt.root['foodSaturationLevel'] = { type: NbtTagType.Float, value: 5.0 };
        fs.writeFileSync(filePath, serializeNbtFile(nbt, true));
        return { success: true, message: `Сытость ${cleanName} восстановлена (офлайн NBT).` };
      }
      if (action === 'heal') {
        nbt.root['Health'] = { type: NbtTagType.Float, value: 20.0 };
        nbt.root['foodLevel'] = { type: NbtTagType.Int, value: 20 };
        nbt.root['foodSaturationLevel'] = { type: NbtTagType.Float, value: 5.0 };
        fs.writeFileSync(filePath, serializeNbtFile(nbt, true));
        return { success: true, message: `Здоровье и сытость ${cleanName} восстановлены (офлайн NBT).` };
      }
      if (action === 'kill') {
        nbt.root['Health'] = { type: NbtTagType.Float, value: 0.0 };
        fs.writeFileSync(filePath, serializeNbtFile(nbt, true));
        return { success: true, message: `Здоровье ${cleanName} обнулено (офлайн NBT).` };
      }
      if (action === 'effect') {
        const norm = normalizeEffectIdentifier(effect);
        const effObj = typeof effect === 'object' && effect ? effect : undefined;
        const cleanEffect = norm?.mcId || norm?.shortId;
        if (!cleanEffect || /^effect_\d+$/.test(cleanEffect)) {
          return { success: false, message: 'Некорректный эффект.' };
        }
        const durTicks = Math.max(20, Math.min(20000000, (Number(effObj?.duration) || 30) * 20));
        const amp = Math.max(0, Math.min(255, Number(effObj?.amplifier) || 0));
        const useLegacyKey = Boolean(nbt.root['ActiveEffects'] && !nbt.root['active_effects']);
        const listKey = useLegacyKey ? 'ActiveEffects' : 'active_effects';
        const existingNode = nbt.root[listKey];
        const existingList =
          existingNode?.type === NbtTagType.List
            ? existingNode.value.filter((v) => v.type === NbtTagType.Compound)
            : [];
        const usesNumericLegacy =
          useLegacyKey &&
          norm?.numId !== null &&
          existingList.some(
            (e) =>
              e.type === NbtTagType.Compound &&
              e.value['Id'] &&
              (e.value['Id'].type === NbtTagType.Byte || e.value['Id'].type === NbtTagType.Int)
          );

        if (usesNumericLegacy && norm?.numId !== null && norm?.numId !== undefined) {
          existingList.push({
            type: NbtTagType.Compound,
            value: {
              Id: { type: NbtTagType.Byte, value: norm.numId },
              Amplifier: { type: NbtTagType.Byte, value: amp },
              Duration: { type: NbtTagType.Int, value: durTicks },
              ShowParticles: { type: NbtTagType.Byte, value: 1 },
              ShowIcon: { type: NbtTagType.Byte, value: 1 },
            },
          });
        } else {
          existingList.push({
            type: NbtTagType.Compound,
            value: {
              id: { type: NbtTagType.String, value: `minecraft:${cleanEffect}` },
              amplifier: { type: NbtTagType.Byte, value: amp },
              duration: { type: NbtTagType.Int, value: durTicks },
              show_particles: { type: NbtTagType.Byte, value: 1 },
              show_icon: { type: NbtTagType.Byte, value: 1 },
            },
          });
        }
        nbt.root[listKey] = { type: NbtTagType.List, itemType: NbtTagType.Compound, value: existingList };
        fs.writeFileSync(filePath, serializeNbtFile(nbt, true));
        return { success: true, message: `Эффект ${cleanEffect} записан в playerdata ${cleanName}.` };
      }
      if (action === 'clear_effect') {
        const norm = normalizeEffectIdentifier(effect);
        if (!norm) {
          return { success: false, message: 'Не указан эффект для снятия.' };
        }
        let removedCount = 0;
        for (const key of ['active_effects', 'ActiveEffects'] as const) {
          const node = nbt.root[key];
          if (!node || node.type !== NbtTagType.List) continue;
          const filtered = node.value.filter((entry) => {
            if (entry.type !== NbtTagType.Compound) return false;
            const idNode = entry.value['id'] || entry.value['Id'];
            if (!idNode) return true;
            let matches = false;
            if (idNode.type === NbtTagType.String) {
              const entryShort = idNode.value.trim().toLowerCase().replace(/^minecraft:/, '');
              matches =
                entryShort === norm.shortId ||
                (norm.mcId !== null && entryShort === norm.mcId);
            } else if (idNode.type === NbtTagType.Byte || idNode.type === NbtTagType.Int) {
              matches = norm.numId !== null && idNode.value === norm.numId;
            }
            if (matches) removedCount += 1;
            return !matches;
          });
          if (filtered.length === 0) {
            delete nbt.root[key];
          } else {
            nbt.root[key] = {
              type: NbtTagType.List,
              itemType: NbtTagType.Compound,
              value: filtered,
            };
          }
        }
        if (removedCount > 0) {
          fs.writeFileSync(filePath, serializeNbtFile(nbt, true));
        }
        return {
          success: true,
          message:
            removedCount > 0
              ? `Эффект ${norm.mcId || norm.shortId} снят с ${cleanName} (офлайн NBT).`
              : `Эффект ${norm.mcId || norm.shortId} не активен у ${cleanName}.`,
        };
      }
      return { success: false, message: 'Неизвестное действие.' };
    } catch (err: any) {
      return { success: false, message: `Ошибка записи playerdata: ${err?.message || err}` };
    }
  }
}
