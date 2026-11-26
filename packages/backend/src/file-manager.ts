import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import type { FileEntry, WorldData, ServerBackup } from '@craft-sphere/shared';
import { FORBIDDEN_EXTENSIONS } from './security-validator.js';
import { rustBridge } from './services/rust-bridge.js';

const WINDOWS_RESERVED_REGEX = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

function assertAllowedFileExtension(fileName: string): void {
  const lower = fileName.trim().toLowerCase();
  const ext = path.extname(lower);
  if (FORBIDDEN_EXTENSIONS.has(ext)) {
    throw new Error(`Загрузка файлов с расширением ${ext} запрещена в целях безопасности.`);
  }
  for (const forbiddenExt of FORBIDDEN_EXTENSIONS) {
    if (lower.endsWith(forbiddenExt)) {
      throw new Error(`Загрузка файлов с расширением ${forbiddenExt} запрещена в целях безопасности.`);
    }
  }
}

function validatePathSafety(targetPath: string): void {
  if (!targetPath) return;
  if (targetPath.includes('\0') || targetPath.includes(':')) {
    throw new Error('Доступ запрещен: обнаружены недопустимые символы (: или null-byte)');
  }
  const parts = targetPath.split(/[/\\]/);
  for (const part of parts) {
    const trimmed = part.trim();
    if (WINDOWS_RESERVED_REGEX.test(trimmed)) {
      throw new Error(`Доступ запрещен: зарезервированное имя устройства Windows (${trimmed})`);
    }
  }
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
      if (err.message?.includes('Доступ запрещен')) throw err;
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
    assertAllowedFileExtension(path.basename(fullPath));
    const parentDir = path.dirname(fullPath);
    if (!fs.existsSync(parentDir)) {
      await fs.promises.mkdir(parentDir, { recursive: true });
    }
    await fs.promises.writeFile(fullPath, content, 'utf8');
    return true;
  }

  public async deleteFile(filePath: string): Promise<boolean> {
    const fullPath = this.resolveSafePath(filePath);
    if (!fs.existsSync(fullPath)) return false;

    const stats = await fs.promises.stat(fullPath);
    if (stats.isDirectory()) {
      await fs.promises.rm(fullPath, { recursive: true, force: true });
    } else {
      await fs.promises.unlink(fullPath);
    }
    return true;
  }

  private prepareUploadDestination(targetSubPath: string, fileName: string): { sanitizedFileName: string; finalPath: string } {
    const sanitizedFileName = path.basename(fileName.trim());
    if (!sanitizedFileName || sanitizedFileName === '.' || sanitizedFileName === '..') {
      throw new Error('Некорректное имя файла');
    }
    assertAllowedFileExtension(sanitizedFileName);
    validatePathSafety(sanitizedFileName);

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
    const entries = await fs.promises.readdir(this.serverDir, { withFileTypes: true });
    const worlds: WorldData[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const worldPath = path.join(this.serverDir, entry.name);
      const levelDatPath = path.join(worldPath, 'level.dat');

      if (fs.existsSync(levelDatPath)) {
        const stats = await fs.promises.stat(levelDatPath);
        const sizeBytes = await this.getDirSize(worldPath);
        worlds.push({
          name: entry.name,
          sizeBytes,
          lastModified: stats.mtime.toISOString(),
          isCurrent: entry.name.toLowerCase() === currentWorldName.toLowerCase(),
        });
      }
    }
    return worlds;
  }

  public async createBackup(worldName: string = 'world', comment?: string): Promise<ServerBackup> {
    const safeWorldPath = this.resolveSafePath(worldName || 'world');
    const backupsDir = path.join(this.serverDir, 'backups');
    await fs.promises.mkdir(backupsDir, { recursive: true });

    const hasWorldDir = fs.existsSync(safeWorldPath) && fs.statSync(safeWorldPath).isDirectory();
    const sourceDir = hasWorldDir ? safeWorldPath : this.serverDir;

    const meta = await rustBridge.createBackup(sourceDir, backupsDir, {
      excludeBackupsDir: sourceDir === this.serverDir,
    });

    const stats = await fs.promises.stat(meta.filePath);
    return {
      id: meta.name,
      fileName: meta.fileName,
      sizeBytes: stats.size,
      createdAt: new Date(meta.timestamp * 1000).toISOString(),
      comment: comment || 'Ручной бэкап',
    };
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
