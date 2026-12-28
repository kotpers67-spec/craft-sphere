import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import type {
  FileEntry,
  WorldData,
  ServerBackup,
  BackupType,
  CreateWorldPayload,
} from '@craft-sphere/shared';
import { getForbiddenExtension, stripTrailingDotsAndSpaces } from './security-validator.js';
import { rustBridge } from './services/rust-bridge.js';
import { NbtTagType, serializeNbtFileAsync } from './nbt-codec.js';

const WINDOWS_RESERVED_REGEX = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
const PROTECTED_UPLOAD_FILES = new Set<string>([
  'craftsphere-server.json',
  'ops.json',
  'whitelist.json',
  'banned-players.json',
  'banned-ips.json',
]);
const WORLD_NAME_REGEX = /^[a-zA-Z0-9_-]{1,32}$/;
const MAX_RESTORE_ENTRIES = 50_000;
const MAX_RESTORE_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_RESTORE_SINGLE_BYTES = 512 * 1024 * 1024;

function normalizeFileNameSegment(raw: string): string {
  if (raw.includes('\0') || raw.includes(':') || /[\x01-\x1F\x7F]/.test(raw)) {
    throw new Error('Доступ запрещен: обнаружены недопустимые символы (: или управляющие байты)');
  }
  const stripped = stripTrailingDotsAndSpaces(raw.trim());
  if (WINDOWS_RESERVED_REGEX.test(stripped)) {
    throw new Error(`Доступ запрещен: зарезервированное имя устройства Windows (${stripped})`);
  }
  return stripped;
}

function assertAllowedFileExtension(fileName: string): string {
  const normalized = normalizeFileNameSegment(fileName);
  if (!normalized || normalized === '.' || normalized === '..') {
    throw new Error('Некорректное имя файла');
  }
  const forbidden = getForbiddenExtension(normalized);
  if (forbidden) {
    throw new Error(`Загрузка файлов с расширением ${forbidden} запрещена в целях безопасности.`);
  }
  return normalized;
}

function validatePathSafety(targetPath: string): void {
  if (!targetPath) return;
  if (targetPath.includes('\0') || targetPath.includes(':') || /[\x01-\x1F\x7F]/.test(targetPath)) {
    throw new Error('Доступ запрещен: обнаружены недопустимые символы (: или null-byte)');
  }
  const parts = targetPath.split(/[/\\]/);
  for (const part of parts) {
    if (!part) continue;
    const trimmed = stripTrailingDotsAndSpaces(part.trim());
    if (WINDOWS_RESERVED_REGEX.test(trimmed)) {
      throw new Error(`Доступ запрещен: зарезервированное имя устройства Windows (${trimmed})`);
    }
  }
}

function parseZipEntries(zipBuf: Buffer): Array<{ name: string; method: number; compressed: Buffer; uncompressedSize: number; isDir: boolean; externalAttr: number }> {
  // Поиск End of Central Directory (с конца буфера, максимум 65557 байт)
  let eocdOffset = -1;
  const searchStart = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= searchStart; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Некорректный ZIP-архив: заголовок EOCD не найден.');
  }
  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  if (totalEntries > MAX_RESTORE_ENTRIES) {
    throw new Error(`Архив содержит слишком много файлов (${totalEntries}).`);
  }
  if (cdOffset >= zipBuf.length) {
    throw new Error('Некорректное смещение центрального каталога ZIP.');
  }

  const out: Array<{ name: string; method: number; compressed: Buffer; uncompressedSize: number; isDir: boolean; externalAttr: number }> = [];
  let ptr = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > zipBuf.length || zipBuf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error('Поврежденная запись центрального каталога ZIP.');
    }
    const method = zipBuf.readUInt16LE(ptr + 10);
    const compressedSize = zipBuf.readUInt32LE(ptr + 20);
    const uncompressedSize = zipBuf.readUInt32LE(ptr + 24);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const externalAttr = zipBuf.readUInt32LE(ptr + 38);
    const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42);

    if (ptr + 46 + nameLen + extraLen + commentLen > zipBuf.length) {
      throw new Error('Выход за границы архива при чтении имени файла.');
    }
    const name = zipBuf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (uncompressedSize > MAX_RESTORE_SINGLE_BYTES) {
      throw new Error(`Файл ${name} превышает допустимый размер при восстановлении.`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_RESTORE_TOTAL_BYTES) {
      throw new Error('Суммарный распакованный размер архива превышает лимит 2 ГБ.');
    }

    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Поврежденный локальный заголовок ZIP для ${name}.`);
    }
    const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compressedSize > zipBuf.length) {
      throw new Error(`Повреждены данные сжатого файла ${name}.`);
    }
    const compressed = zipBuf.subarray(dataStart, dataStart + compressedSize);
    const isDir = name.endsWith('/') || name.endsWith('\\');
    out.push({ name, method, compressed, uncompressedSize, isDir, externalAttr });
  }
  return out;
}

function validateArchiveEntryPath(entryName: string, externalAttr: number): string {
  const posix = entryName.replace(/\\/g, '/');
  if (!posix || posix.includes('\0') || posix.includes(':')) {
    throw new Error(`Небезопасный путь в архиве: ${entryName}`);
  }
  if (posix.startsWith('/') || /^[a-zA-Z]:/.test(posix)) {
    throw new Error(`Абсолютный путь в архиве запрещён: ${entryName}`);
  }
  // Блокируем Unix-симлинки (S_IFLNK = 0o120000 в старших 16 битах externalAttr)
  const unixMode = (externalAttr >>> 16) & 0o170000;
  if (unixMode === 0o120000) {
    throw new Error(`Символические ссылки в архиве запрещены: ${entryName}`);
  }
  const parts = posix.split('/').filter((p) => p.length > 0);
  if (parts.length === 0) {
    throw new Error(`Пустой путь в архиве: ${entryName}`);
  }
  for (const part of parts) {
    if (part === '..' || part === '.') {
      throw new Error(`Path Traversal в архиве заблокирован: ${entryName}`);
    }
    normalizeFileNameSegment(part);
  }
  if (parts[0].toLowerCase() === 'backups') {
    throw new Error('Архив не должен перезаписывать каталог backups/.');
  }
  return parts.join('/');
}

export class FileManager {
  private serverDir: string;

  constructor(serverDir: string) {
    this.serverDir = serverDir;
  }

  public setServerDir(newDir: string): void {
    this.serverDir = path.resolve(newDir);
  }

  private resolveSafePath(relativeSubPath: string): string {
    validatePathSafety(relativeSubPath);

    const resolved = path.resolve(this.serverDir, relativeSubPath || '');
    const relative = path.relative(this.serverDir, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('Доступ запрещен: путь выходит за пределы папки сервера');
    }

    try {
      const serverDirReal = fs.existsSync(this.serverDir) ? fs.realpathSync(this.serverDir) : path.resolve(this.serverDir);

      if (fs.existsSync(resolved)) {
        const realTarget = fs.realpathSync(resolved);
        const relReal = path.relative(serverDirReal, realTarget);
        if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
          throw new Error('Доступ запрещен: символическая ссылка указывает за пределы папки сервера');
        }
      } else {
        let parent = path.dirname(resolved);
        while (parent.length >= this.serverDir.length) {
          if (fs.existsSync(parent)) {
            const realParent = fs.realpathSync(parent);
            const relReal = path.relative(serverDirReal, realParent);
            if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
              throw new Error('Доступ запрещен: символическая ссылка указывает за пределы папки сервера');
            }
            break;
          }
          const nextParent = path.dirname(parent);
          if (nextParent === parent) break;
          parent = nextParent;
        }
      }
    } catch (err: any) {
      if (err?.message?.includes('Доступ запрещен') || err?.code !== 'ENOENT') {
        throw err;
      }
    }

    return resolved;
  }

  public async listFiles(relativeSubPath: string = ''): Promise<FileEntry[]> {
    const targetDir = this.resolveSafePath(relativeSubPath);
    if (!fs.existsSync(targetDir)) return [];

    const entries = await fs.promises.readdir(targetDir, { withFileTypes: true });
    const result: FileEntry[] = [];

    for (const entry of entries) {
      const fullPath = path.join(targetDir, entry.name);
      try {
        const stats = await fs.promises.stat(fullPath);
        const relPath = path.relative(this.serverDir, fullPath).replace(/\\/g, '/');

        result.push({
          name: entry.name,
          path: relPath,
          isDirectory: entry.isDirectory(),
          sizeBytes: entry.isDirectory() ? 0 : stats.size,
          lastModified: stats.mtime.toISOString(),
        });
      } catch {}
    }

    result.sort((a, b) => {
      if (a.isDirectory && !b.isDirectory) return -1;
      if (!a.isDirectory && b.isDirectory) return 1;
      return a.name.localeCompare(b.name);
    });

    return result;
  }

  public async readFile(filePath: string): Promise<string> {
    const fullPath = this.resolveSafePath(filePath);
    return await fs.promises.readFile(fullPath, 'utf8');
  }

  public async writeFile(filePath: string, content: string): Promise<boolean> {
    const fullPath = this.resolveSafePath(filePath);
    const normalizedName = assertAllowedFileExtension(path.basename(fullPath));
    const safeFullPath = path.join(path.dirname(fullPath), normalizedName);
    this.resolveSafePath(path.relative(this.serverDir, safeFullPath));
    const parentDir = path.dirname(safeFullPath);
    if (!fs.existsSync(parentDir)) {
      await fs.promises.mkdir(parentDir, { recursive: true });
    }
    await fs.promises.writeFile(safeFullPath, content, 'utf8');
    return true;
  }

  private prepareUploadDestination(targetSubPath: string, fileName: string): { sanitizedFileName: string; finalPath: string } {
    const rawBase = path.basename(fileName.trim());
    const sanitizedFileName = assertAllowedFileExtension(rawBase);
    validatePathSafety(sanitizedFileName);
    if (PROTECTED_UPLOAD_FILES.has(sanitizedFileName.toLowerCase())) {
      throw new Error(`Загрузка системного файла ${sanitizedFileName} запрещена в целях безопасности.`);
    }

    let targetDir = this.resolveSafePath(targetSubPath || '');
    if (fs.existsSync(targetDir) && !fs.statSync(targetDir).isDirectory()) {
      targetDir = path.dirname(targetDir);
    }

    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const finalPath = path.join(targetDir, sanitizedFileName);
    this.resolveSafePath(path.relative(this.serverDir, finalPath));
    return { sanitizedFileName, finalPath };
  }

  public async saveUploadedStream(targetSubPath: string, fileName: string, fileStream: Readable): Promise<FileEntry> {
    const { sanitizedFileName, finalPath } = this.prepareUploadDestination(targetSubPath, fileName);

    const writeStream = fs.createWriteStream(finalPath);
    try {
      await pipeline(fileStream, writeStream);
    } catch (err) {
      if (fs.existsSync(finalPath)) {
        try { fs.unlinkSync(finalPath); } catch {}
      }
      throw err;
    }

    const stats = await fs.promises.stat(finalPath);
    const relPath = path.relative(this.serverDir, finalPath).replace(/\\/g, '/');

    return {
      name: sanitizedFileName,
      path: relPath,
      isDirectory: false,
      sizeBytes: stats.size,
      lastModified: stats.mtime.toISOString(),
    };
  }

  public async saveUploadedFile(targetSubPath: string, fileName: string, buffer: Buffer): Promise<FileEntry> {
    const { sanitizedFileName, finalPath } = this.prepareUploadDestination(targetSubPath, fileName);

    await fs.promises.writeFile(finalPath, buffer);
    const stats = await fs.promises.stat(finalPath);
    const relPath = path.relative(this.serverDir, finalPath).replace(/\\/g, '/');

    return {
      name: sanitizedFileName,
      path: relPath,
      isDirectory: false,
      sizeBytes: stats.size,
      lastModified: stats.mtime.toISOString(),
    };
  }

  public async saveFile(filePath: string, content: string): Promise<boolean> {
    return this.writeFile(filePath, content);
  }

  private async getDirSize(dirPath: string): Promise<number> {
    let total = 0;
    try {
      const items = await fs.promises.readdir(dirPath, { withFileTypes: true });
      for (const item of items) {
        const full = path.join(dirPath, item.name);
        if (item.isDirectory()) {
          total += await this.getDirSize(full);
        } else if (item.isFile()) {
          const st = await fs.promises.stat(full);
          total += st.size;
        }
      }
    } catch {}
    return total;
  }

  public async listWorlds(currentWorldName: string = 'world'): Promise<WorldData[]> {
    if (!fs.existsSync(this.serverDir)) return [];
    const entries = await fs.promises.readdir(this.serverDir, { withFileTypes: true });
    const worlds: WorldData[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.restore-')) continue;
      const worldPath = path.join(this.serverDir, entry.name);
      const levelDatPath = path.join(worldPath, 'level.dat');

      if (fs.existsSync(levelDatPath)) {
        const stats = await fs.promises.stat(levelDatPath);
        const sizeBytes = await this.getDirSize(worldPath);
        let meta: { seed?: string; generator?: string; hardcore?: boolean } = {};
        const metaPath = path.join(worldPath, 'craftsphere-world.json');
        if (fs.existsSync(metaPath)) {
          try {
            meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8'));
          } catch {}
        }
        worlds.push({
          name: entry.name,
          sizeBytes,
          lastModified: stats.mtime.toISOString(),
          isCurrent: entry.name.toLowerCase() === currentWorldName.toLowerCase(),
          seed: meta.seed,
          generator: meta.generator,
          hardcore: meta.hardcore,
        });
      }
    }
    return worlds;
  }

  public async createWorld(payload: CreateWorldPayload): Promise<WorldData> {
    const cleanName = (payload.name || '').trim();
    if (!WORLD_NAME_REGEX.test(cleanName)) {
      throw new Error('Некорректное имя мира: используйте латинские буквы, цифры, _ или - (1–32 символа).');
    }
    validatePathSafety(cleanName);

    const worldDir = this.resolveSafePath(cleanName);
    if (fs.existsSync(worldDir)) {
      throw new Error(`Папка мира "${cleanName}" уже существует.`);
    }

    const seedRaw = (payload.seed || '').trim();
    let numericSeed = 0n;
    if (seedRaw) {
      if (/^-?\d+$/.test(seedRaw)) {
        try {
          numericSeed = BigInt(seedRaw);
        } catch {
          numericSeed = 0n;
        }
      } else {
        // Стандартный Java String.hashCode() для текстовых сидов Minecraft
        let h = 0;
        for (let i = 0; i < seedRaw.length; i++) {
          h = (Math.imul(31, h) + seedRaw.charCodeAt(i)) | 0;
        }
        numericSeed = BigInt(h);
      }
    }

    const generator = payload.generator || 'default';
    const hardcore = Boolean(payload.hardcore);
    const mcGeneratorName =
      generator === 'flat'
        ? 'flat'
        : generator === 'largeBiomes'
          ? 'largeBiomes'
          : generator === 'amplified'
            ? 'amplified'
            : 'default';

    await fs.promises.mkdir(worldDir, { recursive: true });
    try {
      const levelDat = await serializeNbtFileAsync({
        name: '',
        root: {
          Data: {
            type: NbtTagType.Compound,
            value: {
              LevelName: { type: NbtTagType.String, value: cleanName },
              RandomSeed: { type: NbtTagType.Long, value: numericSeed },
              generatorName: { type: NbtTagType.String, value: mcGeneratorName },
              hardcore: { type: NbtTagType.Byte, value: hardcore ? 1 : 0 },
              initialized: { type: NbtTagType.Byte, value: 0 },
              version: { type: NbtTagType.Int, value: 19133 },
              LastPlayed: { type: NbtTagType.Long, value: BigInt(Date.now()) },
            },
          },
        },
      });
      await fs.promises.writeFile(path.join(worldDir, 'level.dat'), levelDat);
      await fs.promises.writeFile(
        path.join(worldDir, 'craftsphere-world.json'),
        JSON.stringify(
          {
            name: cleanName,
            seed: seedRaw || undefined,
            generator,
            hardcore,
            createdAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf8'
      );
    } catch (err) {
      await fs.promises.rm(worldDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }

    const stats = await fs.promises.stat(path.join(worldDir, 'level.dat'));
    const sizeBytes = await this.getDirSize(worldDir);
    return {
      name: cleanName,
      sizeBytes,
      lastModified: stats.mtime.toISOString(),
      isCurrent: payload.setActive !== false,
      seed: seedRaw || undefined,
      generator,
      hardcore,
    };
  }

  public async exportWorldToTempZip(worldName: string): Promise<{ filePath: string; fileName: string; cleanup: () => Promise<void> }> {
    const cleanName = path.basename((worldName || '').trim());
    if (!cleanName || cleanName === '.' || cleanName === '..') {
      throw new Error('Некорректное имя мира.');
    }
    const worldDir = this.resolveSafePath(cleanName);
    if (!fs.existsSync(worldDir) || !fs.statSync(worldDir).isDirectory()) {
      throw new Error(`Мир "${cleanName}" не найден.`);
    }

    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'craftsphere-world-export-'));
    const meta = await rustBridge.createBackup(worldDir, tmpDir, {
      customName: cleanName,
      excludeBackupsDir: true,
      backupType: 'world_only',
    });
    return {
      filePath: meta.filePath,
      fileName: `${cleanName}.zip`,
      cleanup: async () => {
        await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      },
    };
  }

  public async createBackup(
    worldName: string = 'world',
    comment?: string,
    backupType: BackupType = 'world_only'
  ): Promise<ServerBackup> {
    const backupsDir = path.join(this.serverDir, 'backups');
    await fs.promises.mkdir(backupsDir, { recursive: true });

    let sourceDir = this.serverDir;
    if (backupType === 'world_only') {
      const safeWorldPath = this.resolveSafePath(worldName || 'world');
      if (!fs.existsSync(safeWorldPath) || !fs.statSync(safeWorldPath).isDirectory()) {
        throw new Error(`Папка мира "${worldName || 'world'}" не найдена. Для полного бэкапа укажите backupType: "full".`);
      }
      sourceDir = safeWorldPath;
    }

    const meta = await rustBridge.createBackup(sourceDir, backupsDir, {
      excludeBackupsDir: true,
      backupType,
    });

    const stats = await fs.promises.stat(meta.filePath);
    return {
      id: meta.name,
      fileName: meta.fileName,
      sizeBytes: stats.size,
      createdAt: new Date(meta.timestamp * 1000).toISOString(),
      comment: comment || 'Ручной бэкап',
      backupType,
    };
  }

  public async restoreBackup(
    backupId: string,
    activeWorldName: string = 'world'
  ): Promise<{ backupId: string; restoredFiles: number; restoredTarget: string }> {
    const backups = await this.listBackups();
    const target = backups.find((b) => b.id === backupId || b.fileName === backupId);
    if (!target) {
      throw new Error(`Бэкап "${backupId}" не найден.`);
    }

    const backupsDir = path.join(this.serverDir, 'backups');
    const archivePath = path.join(backupsDir, path.basename(target.fileName));
    const realBackupsDir = fs.realpathSync(backupsDir);
    const realArchive = fs.realpathSync(archivePath);
    const relCheck = path.relative(realBackupsDir, realArchive);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error('Доступ запрещен: архив бэкапа указывает за пределы backups/.');
    }

    const zipBuf = await fs.promises.readFile(realArchive);
    const entries = parseZipEntries(zipBuf);
    if (entries.length === 0) {
      throw new Error('Архив бэкапа пуст.');
    }

    const validatedEntries = entries.map((e) => ({
      ...e,
      safeRel: validateArchiveEntryPath(e.name, e.externalAttr),
    }));

    // Определяем тип архива: если level.dat в корне — это бэкап мира
    const isWorldArchive = validatedEntries.some((e) => e.safeRel.toLowerCase() === 'level.dat');
    const stageDir = await fs.promises.mkdtemp(path.join(this.serverDir, '.restore-stage-'));
    let restoredFiles = 0;

    try {
      for (const entry of validatedEntries) {
        if (entry.isDir) {
          await fs.promises.mkdir(path.join(stageDir, entry.safeRel), { recursive: true });
          continue;
        }
        const outPath = path.join(stageDir, entry.safeRel);
        const relOut = path.relative(stageDir, outPath);
        if (relOut.startsWith('..') || path.isAbsolute(relOut)) {
          throw new Error(`Path Traversal заблокирован: ${entry.safeRel}`);
        }
        await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
        let data: Buffer;
        if (entry.method === 0) {
          data = entry.compressed;
        } else if (entry.method === 8) {
          data = inflateRawSync(entry.compressed, { maxOutputLength: MAX_RESTORE_SINGLE_BYTES });
        } else {
          throw new Error(`Неподдерживаемый метод сжатия ZIP (${entry.method}) для ${entry.safeRel}`);
        }
        await fs.promises.writeFile(outPath, data);
        restoredFiles++;
      }

      if (isWorldArchive) {
        const safeWorld = path.basename(activeWorldName || 'world');
        const destWorldDir = this.resolveSafePath(safeWorld);
        const rollbackDir = path.join(this.serverDir, `.restore-rollback-${Date.now()}`);
        let movedOld = false;
        try {
          if (fs.existsSync(destWorldDir)) {
            await fs.promises.rename(destWorldDir, rollbackDir);
            movedOld = true;
          }
          await fs.promises.rename(stageDir, destWorldDir);
          if (movedOld) {
            await fs.promises.rm(rollbackDir, { recursive: true, force: true }).catch(() => {});
          }
        } catch (swapErr) {
          if (movedOld && !fs.existsSync(destWorldDir) && fs.existsSync(rollbackDir)) {
            await fs.promises.rename(rollbackDir, destWorldDir).catch(() => {});
          }
          throw swapErr;
        }
        return { backupId: target.id, restoredFiles, restoredTarget: safeWorld };
      } else {
        // Атомарная замена элементов верхнего уровня с откатом при ошибке
        const topEntries = await fs.promises.readdir(stageDir, { withFileTypes: true });
        const backupsRollback: Array<{ dest: string; backup: string; existed: boolean }> = [];
        try {
          for (const te of topEntries) {
            if (te.name.toLowerCase() === 'backups') continue;
            const src = path.join(stageDir, te.name);
            const dest = this.resolveSafePath(te.name);
            const bak = path.join(this.serverDir, `.restore-old-${Date.now()}-${te.name}`);
            const existed = fs.existsSync(dest);
            if (existed) {
              await fs.promises.rename(dest, bak);
            }
            backupsRollback.push({ dest, backup: bak, existed });
            await fs.promises.rename(src, dest);
          }
          for (const item of backupsRollback) {
            if (item.existed) {
              await fs.promises.rm(item.backup, { recursive: true, force: true }).catch(() => {});
            }
          }
        } catch (swapErr) {
          for (const item of backupsRollback.reverse()) {
            await fs.promises.rm(item.dest, { recursive: true, force: true }).catch(() => {});
            if (item.existed && fs.existsSync(item.backup)) {
              await fs.promises.rename(item.backup, item.dest).catch(() => {});
            }
          }
          throw swapErr;
        }
        return { backupId: target.id, restoredFiles, restoredTarget: 'server' };
      }
    } finally {
      await fs.promises.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  public async listBackups(): Promise<ServerBackup[]> {
    const backupsDir = path.join(this.serverDir, 'backups');
    if (!fs.existsSync(backupsDir)) return [];

    const entries = await fs.promises.readdir(backupsDir, { withFileTypes: true });
    const result: ServerBackup[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.zip')) continue;
      const fullPath = path.join(backupsDir, entry.name);
      try {
        const stats = await fs.promises.stat(fullPath);
        result.push({
          id: entry.name.replace('.zip', ''),
          fileName: entry.name,
          sizeBytes: stats.size,
          createdAt: stats.birthtime.toISOString(),
        });
      } catch {}
    }
    return result;
  }

  public async searchFiles(
    query: string,
    mode: 'name' | 'content' | 'both' = 'both',
    limit = 100
  ): Promise<
    Array<{
      path: string;
      name: string;
      isDirectory: boolean;
      matchType: 'name' | 'content';
      lineNumber?: number;
      lineText?: string;
    }>
  > {
    const q = query.trim().toLowerCase();
    if (!q) return [];

    const TEXT_EXTS = new Set([
      '.yml', '.yaml', '.properties', '.json', '.toml', '.conf',
      '.txt', '.log', '.cfg', '.mcmeta', '.ini', '.sh', '.bat', '.ps1', '.md',
    ]);
    const SKIP_DIRS = new Set(['.git', 'node_modules', 'libraries', 'cache', 'versions']);
    const results: Array<{
      path: string;
      name: string;
      isDirectory: boolean;
      matchType: 'name' | 'content';
      lineNumber?: number;
      lineText?: string;
    }> = [];

    const walk = async (dir: string) => {
      if (results.length >= limit) return;
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (results.length >= limit) break;
        const fullPath = path.join(dir, entry.name);
        const relPath = path.relative(this.serverDir, fullPath).replace(/\\/g, '/');

        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name.toLowerCase())) continue;
          if ((mode === 'name' || mode === 'both') && entry.name.toLowerCase().includes(q)) {
            results.push({ path: relPath, name: entry.name, isDirectory: true, matchType: 'name' });
          }
          await walk(fullPath);
          continue;
        }

        if ((mode === 'name' || mode === 'both') && entry.name.toLowerCase().includes(q)) {
          results.push({ path: relPath, name: entry.name, isDirectory: false, matchType: 'name' });
          if (results.length >= limit) break;
        }

        if (mode === 'content' || mode === 'both') {
          const ext = path.extname(entry.name).toLowerCase();
          if (!TEXT_EXTS.has(ext) && entry.name.toLowerCase() !== 'eula.txt') continue;
          try {
            const st = await fs.promises.stat(fullPath);
            if (st.size > 2 * 1024 * 1024) continue;
            const raw = await fs.promises.readFile(fullPath, 'utf8');
            const lines = raw.split(/\r?\n/);
            let matchedInFile = 0;
            for (let i = 0; i < lines.length; i++) {
              if (lines[i].toLowerCase().includes(q)) {
                results.push({
                  path: relPath,
                  name: entry.name,
                  isDirectory: false,
                  matchType: 'content',
                  lineNumber: i + 1,
                  lineText: lines[i].trim().slice(0, 160),
                });
                matchedInFile += 1;
                if (matchedInFile >= 5 || results.length >= limit) break;
              }
            }
          } catch {
            // ignore unreadable files
          }
        }
      }
    };

    await walk(this.serverDir);
    return results;
  }
}
