import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { session } from 'electron';
import { byeDpiRust } from './byedpi-rust';

function isSpawnableBinary(filePath: string): boolean {
  if (!filePath) return false;
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  if (normalized.includes('.asar/')) return false;
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export class ByeDpiManager {
  private static instance: ByeDpiManager;
  private process: ChildProcess | null = null;
  private isEnabled: boolean = false;
  private isReusedExisting: boolean = false;
  private readonly port: number = 10808;

  private constructor() {}

  public static getInstance(): ByeDpiManager {
    if (!ByeDpiManager.instance) {
      ByeDpiManager.instance = new ByeDpiManager();
    }
    return ByeDpiManager.instance;
  }

  private resolveBinaryPath(): string | null {
    const resourcesPath = process.resourcesPath || '';
    const candidates: string[] = [];

    if (resourcesPath) {
      candidates.push(
        path.resolve(resourcesPath, 'assets/bin/ciadpi.exe'),
        path.resolve(resourcesPath, 'app.asar.unpacked/assets/bin/ciadpi.exe'),
        path.resolve(resourcesPath, 'app/assets/bin/ciadpi.exe'),
        path.resolve(resourcesPath, 'bin/ciadpi.exe')
      );
    }

    candidates.push(
      path.resolve(__dirname, '../../../assets/bin/ciadpi.exe'),
      path.resolve(__dirname, '../../assets/bin/ciadpi.exe'),
      path.resolve(process.cwd(), 'assets/bin/ciadpi.exe')
    );

    for (const p of candidates) {
      if (isSpawnableBinary(p)) {
        return p;
      }
    }
    return null;
  }

  private async setDirectProxy(): Promise<void> {
    try {
      await session.defaultSession.setProxy({ mode: 'direct' });
    } catch (err) {
      console.warn('[ByeDPI] Не удалось сбросить прокси на direct:', err);
    }
  }

  public async start(): Promise<boolean> {
    if (this.process || this.isReusedExisting) return this.isEnabled;

    // Проверяем: возможно, ByeDPI или SOCKS5 прокси уже активен на порту 10808
    const alreadyRunning = await this.checkHealth();
    if (alreadyRunning) {
      console.log(`[ByeDPI] Обнаружен уже активный SOCKS5 на 127.0.0.1:${this.port}. Переиспользуем существующий инстанс.`);
      this.isReusedExisting = true;
      await session.defaultSession.setProxy({
        proxyRules: `socks5://127.0.0.1:${this.port}`,
        proxyBypassRules: 'localhost,127.0.0.1,*.local',
      });
      this.isEnabled = true;
      return true;
    }

    const binPath = this.resolveBinaryPath();
    if (!binPath) {
      console.warn('[ByeDPI] Бинарный файл ciadpi.exe не найден. Работаем с прямым соединением (direct).');
      await this.setDirectProxy();
      this.isEnabled = false;
      return false;
    }

    try {
      console.log(`[ByeDPI] Запуск службы обхода DPI на 127.0.0.1:${this.port}...`);

      const args = await byeDpiRust.getByeDpiArgs(this.port);
      console.log(`[ByeDPI] Флаги запуска: ${args.join(' ')}`);

      const spawned = spawn(binPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'ignore'],
      });
      this.process = spawned;

      spawned.on('error', (err) => {
        console.error('[ByeDPI ERROR]', err);
        if (this.process === spawned) {
          this.process = null;
          if (this.isEnabled) {
            this.isEnabled = false;
            void this.setDirectProxy();
          }
        }
      });

      spawned.on('exit', () => {
        if (this.process === spawned) {
          this.process = null;
          if (this.isEnabled && !this.isReusedExisting) {
            console.warn('[ByeDPI] Процесс завершился неожиданно — откат на прямое соединение (direct).');
            this.isEnabled = false;
            void this.setDirectProxy();
          }
        }
      });

      // Валидация SOCKS5 handshake (до 10 попыток с интервалом 100 мс)
      let isReady = false;
      for (let i = 0; i < 10; i++) {
        if (this.process !== spawned) break;
        await new Promise((r) => setTimeout(r, 100));
        isReady = await byeDpiRust.probeSocks5('127.0.0.1', this.port, 500);
        if (isReady) break;
      }

      if (!isReady) {
        console.warn(`[ByeDPI] SOCKS5 handshake не подтверждён на 127.0.0.1:${this.port} — откат на прямое соединение (direct).`);
        if (this.process === spawned) {
          try {
            spawned.kill();
          } catch {}
          this.process = null;
        }
        await this.setDirectProxy();
        this.isEnabled = false;
        return false;
      }

      console.log(`[ByeDPI] SOCKS5 handshake подтверждён на 127.0.0.1:${this.port}.`);
      await session.defaultSession.setProxy({
        proxyRules: `socks5://127.0.0.1:${this.port}`,
        proxyBypassRules: 'localhost,127.0.0.1,*.local',
      });

      console.log(`[ByeDPI] Прокси socks5://127.0.0.1:${this.port} активирован в Electron.`);
      this.isEnabled = true;
      return true;
    } catch (err) {
      console.error('[ByeDPI] Не удалось активировать прокси, откат на direct:', err);
      await this.setDirectProxy();
      this.isEnabled = false;
      return false;
    }
  }

  public async stop(): Promise<void> {
    if (this.process) {
      const proc = this.process;
      this.process = null;
      try {
        proc.kill();
      } catch {}
    }
    this.isReusedExisting = false;
    this.isEnabled = false;

    await this.setDirectProxy();
    console.log('[ByeDPI] Прокси отключен, прямое соединение восстановлено.');
  }

  public async toggle(enable?: boolean): Promise<boolean> {
    const target = enable !== undefined ? enable : !this.isEnabled;
    if (target) {
      return await this.start();
    } else {
      await this.stop();
      return false;
    }
  }

  public isActive(): boolean {
    return this.isEnabled && (this.process !== null || this.isReusedExisting);
  }

  /**
   * Проверка доступности SOCKS5 прокси.
   */
  public async checkHealth(): Promise<boolean> {
    return await byeDpiRust.probeSocks5('127.0.0.1', this.port, 1000);
  }
}

export const byeDpiManager = ByeDpiManager.getInstance();
