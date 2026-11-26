import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

export function getCurrentDir(): string {
  try {
    if (typeof __filename === 'string' && __filename && path.isAbsolute(__filename)) {
      return path.dirname(__filename);
    }
  } catch {}
  try {
    if (typeof __dirname === 'string' && __dirname && path.isAbsolute(__dirname)) {
      return __dirname;
    }
  } catch {}
  return typeof __dirname === 'string' && __dirname ? path.resolve(__dirname) : process.cwd();
}

export interface NativeRustCore {
  probe_socks5?(ip: string, port: number, timeoutMs: number): Promise<boolean>;
  probeSocks5?(ip: string, port: number, timeoutMs: number): Promise<boolean>;
}

export class ByeDpiRustBridge {
  private static instance: ByeDpiRustBridge;
  private cachedCliPath: string | null = null;
  private nativeModule: NativeRustCore | null = null;
  private nativeModuleAttempted: boolean = false;

  public static getInstance(): ByeDpiRustBridge {
    if (!ByeDpiRustBridge.instance) {
      ByeDpiRustBridge.instance = new ByeDpiRustBridge();
    }
    return ByeDpiRustBridge.instance;
  }

  /**
   * Поиск бинарника craft-sphere-cli.exe по стандартным путям проекта и продакшен сборки.
   */
  public resolveCliPath(): string | null {
    if (this.cachedCliPath && fs.existsSync(this.cachedCliPath)) {
      return this.cachedCliPath;
    }

    const currentDir = getCurrentDir();
    const candidates = [
      path.resolve(currentDir, '../bin/craft-sphere-cli.exe'),
      path.resolve(currentDir, '../../bin/craft-sphere-cli.exe'),
      path.resolve(process.resourcesPath || '', 'bin/craft-sphere-cli.exe'),
      path.resolve(process.resourcesPath || '', 'assets/bin/craft-sphere-cli.exe'),
      path.resolve(currentDir, '../../rust-core/target/release/craft-sphere-cli.exe'),
      path.resolve(currentDir, '../../rust-core/target/debug/craft-sphere-cli.exe'),
      path.resolve(currentDir, '../../../assets/bin/craft-sphere-cli.exe'),
      path.resolve(process.cwd(), 'packages/electron/bin/craft-sphere-cli.exe'),
      path.resolve(process.cwd(), 'packages/rust-core/target/release/craft-sphere-cli.exe'),
      path.resolve(process.cwd(), 'bin/craft-sphere-cli.exe'),
    ];

    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate)) {
        this.cachedCliPath = candidate;
        return candidate;
      }
    }

    return null;
  }

  /**
   * Попытка подключить нативный модуль craft-sphere-rust.node (N-API)
   */
  public getNativeModule(): NativeRustCore | null {
    if (this.nativeModuleAttempted) {
      return this.nativeModule;
    }
    this.nativeModuleAttempted = true;

    const currentDir = getCurrentDir();
    const candidateNodePaths = [
      path.resolve(process.resourcesPath || '', 'app/backend/dist/craft-sphere-rust.node'),
      path.resolve(process.resourcesPath || '', 'app/packages/backend/craft-sphere-rust.node'),
      path.resolve(process.resourcesPath || '', 'bin/craft-sphere-rust.node'),
      path.resolve(currentDir, '../backend/dist/craft-sphere-rust.node'),
      path.resolve(currentDir, '../../backend/dist/craft-sphere-rust.node'),
      path.resolve(currentDir, '../craft-sphere-rust.node'),
      path.resolve(currentDir, '../../rust-core/craft-sphere-rust.node'),
      path.resolve(currentDir, '../../rust-core/target/release/craft-sphere-rust.node'),
      path.resolve(process.cwd(), 'packages/rust-core/craft-sphere-rust.node'),
    ];

    for (const nodePath of candidateNodePaths) {
      if (fs.existsSync(nodePath)) {
        try {
          const mod = require(nodePath);
          this.nativeModule = mod;
          return this.nativeModule;
        } catch {
          // Игнорируем ошибку загрузки, используем CLI / TCP fallback
        }
      }
    }

    return null;
  }

  /**
   * Fallback массив аргументов ByeDPI по умолчанию.
   */
  public getDefaultArgs(port: number = 10808, ttl?: number): string[] {
    const args = [
      '-i', '127.0.0.1',
      '-p', String(port),
    ];

    if (ttl !== undefined && ttl > 0) {
      args.push('--ttl', String(ttl));
    }

    args.push(
      '--split', '1',
      '--disorder', '3+s',
      '--mod-http=h,d',
      '--auto=torst',
      '--tlsrec', '1+s'
    );

    return args;
  }

  /**
   * Получение аргументов запуска ciadpi из craft-sphere-cli.exe (асинхронно)
   */
  public async getByeDpiArgs(port: number = 10808, ttl?: number): Promise<string[]> {
    const cliPath = this.resolveCliPath();
    if (!cliPath) {
      return this.getDefaultArgs(port, ttl);
    }

    try {
      const cliArgs = ['byedpi-args', String(port)];
      if (ttl !== undefined && ttl > 0) {
        cliArgs.push(String(ttl));
      }

      const { stdout } = await execFileAsync(cliPath, cliArgs, {
        windowsHide: true,
        timeout: 4000,
      });

      const output = stdout.trim();
      if (!output) {
        return this.getDefaultArgs(port, ttl);
      }

      const parsedArgs = output.split(/\s+/).filter(Boolean);
      return parsedArgs.length > 0 ? parsedArgs : this.getDefaultArgs(port, ttl);
    } catch (err) {
      console.warn('[ByeDpiRust] Не удалось получить аргументы через Rust CLI, переключаемся на fallback:', err);
      return this.getDefaultArgs(port, ttl);
    }
  }

  /**
   * Синхронное получение аргументов запуска ciadpi из craft-sphere-cli.exe
   */
  public getByeDpiArgsSync(port: number = 10808, ttl?: number): string[] {
    const cliPath = this.resolveCliPath();
    if (!cliPath) {
      return this.getDefaultArgs(port, ttl);
    }

    try {
      const cliArgs = ['byedpi-args', String(port)];
      if (ttl !== undefined && ttl > 0) {
        cliArgs.push(String(ttl));
      }

      const output = execFileSync(cliPath, cliArgs, {
        windowsHide: true,
        timeout: 3000,
        encoding: 'utf8',
      }).trim();

      if (!output) {
        return this.getDefaultArgs(port, ttl);
      }

      const parsedArgs = output.split(/\s+/).filter(Boolean);
      return parsedArgs.length > 0 ? parsedArgs : this.getDefaultArgs(port, ttl);
    } catch {
      return this.getDefaultArgs(port, ttl);
    }
  }

  /**
   * Проверка SOCKS5 handshake (RFC 1928):
   * 1. Сначала N-API (probe_socks5 / probeSocks5)
   * 2. Затем CLI (craft-sphere-cli probe-socks5)
   * 3. Fallback: сокет RFC 1928 (запрос [0x05, 0x01, 0x00], ответ [0x05, 0x00])
   */
  public async probeSocks5(
    host: string = '127.0.0.1',
    port: number = 10808,
    timeoutMs: number = 3000
  ): Promise<boolean> {
    // 1. Попытка через N-API ядро Rust
    const native = this.getNativeModule();
    if (native) {
      try {
        if (typeof native.probe_socks5 === 'function') {
          return await native.probe_socks5(host, port, timeoutMs);
        }
        if (typeof native.probeSocks5 === 'function') {
          return await native.probeSocks5(host, port, timeoutMs);
        }
      } catch {
        // Ошибка вызова N-API, переходим к CLI
      }
    }

    // 2. Попытка через Rust CLI
    const cliPath = this.resolveCliPath();
    if (cliPath) {
      try {
        const { stdout } = await execFileAsync(
          cliPath,
          ['probe-socks5', host, String(port), String(timeoutMs)],
          {
            windowsHide: true,
            timeout: timeoutMs + 1000,
          }
        );
        if (stdout.trim().toLowerCase() === 'true') {
          return true;
        }
      } catch {
        // Ошибка CLI, переходим к прямому сокету
      }
    }

    // 3. Fallback: Прямая проверка SOCKS5 рукопожатия RFC 1928 через net.Socket
    return this.probeSocks5TcpSocket(host, port, timeoutMs);
  }

  /**
   * Чистая реализация SOCKS5 Handshake RFC 1928 через net.Socket
   */
  private probeSocks5TcpSocket(
    host: string,
    port: number,
    timeoutMs: number
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;

      const finish = (result: boolean) => {
        if (!settled) {
          settled = true;
          socket.removeAllListeners();
          socket.destroy();
          resolve(result);
        }
      };

      socket.setTimeout(timeoutMs);

      socket.on('connect', () => {
        // SOCKS5 greeting: Version 5, 1 метод аутентификации, 0x00 (NO AUTH)
        socket.write(Buffer.from([0x05, 0x01, 0x00]));
      });

      socket.on('data', (data) => {
        // SOCKS5 response: [0x05, 0x00] - версия 5, метод принят
        if (data.length >= 2 && data[0] === 0x05 && data[1] === 0x00) {
          finish(true);
        } else {
          finish(false);
        }
      });

      socket.on('timeout', () => finish(false));
      socket.on('error', () => finish(false));
      socket.on('close', () => finish(false));

      socket.connect(port, host);
    });
  }
}

export const byeDpiRust = ByeDpiRustBridge.getInstance();
export const getByeDpiArgs = (port: number = 10808, ttl?: number) => byeDpiRust.getByeDpiArgs(port, ttl);
export const probeSocks5 = (host: string = '127.0.0.1', port: number = 10808, timeoutMs: number = 3000) =>
  byeDpiRust.probeSocks5(host, port, timeoutMs);
