import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { session } from 'electron';
import { byeDpiRust } from './byedpi-rust';

export class ByeDpiManager {
  private static instance: ByeDpiManager;
  private process: ChildProcess | null = null;
  private isEnabled: boolean = true;
  private readonly port: number = 10808;

  private constructor() {}

  public static getInstance(): ByeDpiManager {
    if (!ByeDpiManager.instance) {
      ByeDpiManager.instance = new ByeDpiManager();
    }
    return ByeDpiManager.instance;
  }

  private resolveBinaryPath(): string | null {
    const candidates = [
      path.resolve(__dirname, '../../assets/bin/ciadpi.exe'),
      path.resolve(__dirname, '../../../assets/bin/ciadpi.exe'),
      path.resolve(process.resourcesPath || '', 'app/assets/bin/ciadpi.exe'),
      path.resolve(process.resourcesPath || '', 'assets/bin/ciadpi.exe'),
      'F:\\Projects\\craft-sphere\\assets\\bin\\ciadpi.exe',
      'F:\\Projects\\telegram-pc-controller\\tools\\byedpi\\ciadpi.exe',
    ];

    for (const p of candidates) {
      if (fs.existsSync(p)) {
        return p;
      }
    }
    return null;
  }

  private isReusedExisting: boolean = false;

  public async start(): Promise<boolean> {
    if (this.process || this.isReusedExisting) return true;

    // Проверяем: возможно, ByeDPI или SOCKS5 VPN уже запущен на порту 10808
    const alreadyRunning = await this.checkHealth();
    if (alreadyRunning) {
      console.log(`[ByeDPI] Обнаружен уже активный SOCKS5 VPN на 127.0.0.1:${this.port}. Переиспользуем существующий единый инстанс без запуска дубликата.`);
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
      console.warn('[ByeDPI] Бинарный файл ciadpi.exe не найден.');
      return false;
    }

    try {
      console.log(`[ByeDPI] Запуск службы обхода DPI на 127.0.0.1:${this.port}...`);

      // Получаем аргументы запуска через Rust CLI / Rust bridge с fallback на стандартные
      const args = await byeDpiRust.getByeDpiArgs(this.port);
      console.log(`[ByeDPI] Флаги запуска (Rust Core): ${args.join(' ')}`);

      this.process = spawn(binPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'ignore'],
      });

      this.process.on('error', (err) => {
        console.error('[ByeDPI ERROR]', err);
        this.process = null;
      });

      this.process.on('exit', () => {
        this.process = null;
      });

      // Валидация SOCKS5 handshake через Rust ядро (до 10 попыток с интервалом 100 мс)
      let isReady = false;
      for (let i = 0; i < 10; i++) {
        if (!this.process) break;
        await new Promise((r) => setTimeout(r, 100));
        isReady = await byeDpiRust.probeSocks5('127.0.0.1', this.port, 500);
        if (isReady) break;
      }

      if (isReady) {
        console.log(`[ByeDPI] SOCKS5 handshake успешно подтвержден через Rust ядро на 127.0.0.1:${this.port}.`);
      } else {
        console.warn('[ByeDPI] SOCKS5 handshake не ответил вовремя, продолжаем настройку прокси.');
      }

      // Настройка Electron SOCKS5 прокси для обхода DPI
      await session.defaultSession.setProxy({
        proxyRules: `socks5://127.0.0.1:${this.port}`,
        proxyBypassRules: 'localhost,127.0.0.1,*.local',
      });

      console.log(`[ByeDPI] Прокси socks5://127.0.0.1:${this.port} успешно активирован в Electron.`);
      this.isEnabled = true;
      return true;
    } catch (err) {
      console.error('[ByeDPI] Не удалось активировать прокси:', err);
      return false;
    }
  }

  public async stop(): Promise<void> {
    if (this.process) {
      try {
        this.process.kill();
      } catch {}
      this.process = null;
    }
    this.isReusedExisting = false;

    try {
      await session.defaultSession.setProxy({ proxyRules: '' });
      console.log('[ByeDPI] Прокси отключен, прямое соединение восстановлено.');
    } catch {}

    this.isEnabled = false;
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
   * Проверка доступности SOCKS5 прокси через Rust ядро
   */
  public async checkHealth(): Promise<boolean> {
    return await byeDpiRust.probeSocks5('127.0.0.1', this.port, 1000);
  }
}

export const byeDpiManager = ByeDpiManager.getInstance();
