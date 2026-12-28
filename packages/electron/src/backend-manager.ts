import { app } from 'electron';
import { ChildProcess, spawn } from 'child_process';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import http from 'http';

export type BackendLifecycleStatus =
  | 'starting'
  | 'online'
  | 'restarting'
  | 'stopping'
  | 'offline'
  | 'error';

function resolveBackendPath(): string {
  const resourcesPath = process.resourcesPath || '';
  const candidates: string[] = [];

  if (resourcesPath) {
    candidates.push(
      path.resolve(resourcesPath, 'app.asar/backend'),
      path.resolve(resourcesPath, 'app.asar/packages/backend'),
      path.resolve(resourcesPath, 'app/backend'),
      path.resolve(resourcesPath, 'app/packages/backend')
    );
  }

  candidates.push(
    path.resolve(__dirname, '../backend'),
    path.resolve(__dirname, '../../backend'),
    path.resolve(__dirname, '../../../packages/backend'),
    path.resolve(process.cwd(), 'packages/backend')
  );

  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'dist/index.js'))) return c;
  }
  return path.resolve(__dirname, '../backend');
}

function isDirWritable(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath)) return false;
    const probeFile = path.join(dirPath, `.cs-write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probeFile, '');
    fs.unlinkSync(probeFile);
    return true;
  } catch {
    return false;
  }
}

export class BackendProcessManager {
  private backendProcess: ChildProcess | null = null;
  private readonly port: number = 3001;
  private readonly authToken: string;
  private isStopping: boolean = false;
  private crashCount: number = 0;
  private status: BackendLifecycleStatus = 'offline';
  private onStatusChange?: (status: BackendLifecycleStatus) => void;

  constructor(
    private readonly isDev: boolean,
    onStatusChange?: (status: BackendLifecycleStatus) => void
  ) {
    const envToken = process.env.CRAFTSPHERE_AUTH_TOKEN?.trim();
    this.authToken = envToken && envToken.length >= 32
      ? envToken
      : crypto.randomBytes(32).toString('hex');
    this.onStatusChange = onStatusChange;
  }

  public getPort(): number {
    return this.port;
  }

  public getBaseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  public getAuthToken(): string {
    return this.authToken;
  }

  public getStatus(): BackendLifecycleStatus {
    return this.status;
  }

  public setOnStatusChange(cb: (status: BackendLifecycleStatus) => void): void {
    this.onStatusChange = cb;
  }

  private emitStatus(next: BackendLifecycleStatus): void {
    if (this.status === next) return;
    this.status = next;
    try {
      this.onStatusChange?.(next);
    } catch {}
  }

  private probeHttp(urlPath: string, timeoutMs: number = 500): Promise<{ ok: boolean; statusCode?: number; contentType: string }> {
    return new Promise((resolve) => {
      const req = http.get(
        {
          hostname: '127.0.0.1',
          port: this.port,
          path: urlPath,
          timeout: timeoutMs,
        },
        (res) => {
          const contentType = String(res.headers['content-type'] || '').toLowerCase();
          res.resume();
          resolve({
            ok: res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 400,
            statusCode: res.statusCode,
            contentType,
          });
        }
      );
      req.on('error', () => resolve({ ok: false, contentType: '' }));
      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, contentType: '' });
      });
    });
  }

  /**
   * Ожидает готовности backend HTTP и проверяет, раздаёт ли он frontend/dist на "/".
   */
  public async waitForReady(timeoutMs: number = 15000): Promise<'frontend' | 'backend' | 'none'> {
    const deadline = Date.now() + timeoutMs;
    let backendSeenAt = 0;

    while (Date.now() < deadline && !this.isStopping) {
      const rootProbe = await this.probeHttp('/', 600);
      if (rootProbe.ok && rootProbe.contentType.includes('text/html')) {
        this.emitStatus('online');
        return 'frontend';
      }

      const healthProbe = await this.probeHttp('/api/health', 600);
      if (healthProbe.statusCode !== undefined) {
        this.emitStatus('online');
        if (!backendSeenAt) backendSeenAt = Date.now();
        // Если backend уже отвечает, но "/" не отдаёт HTML после нескольких проверок — переходим к fallback
        if (Date.now() - backendSeenAt > 1000) {
          return 'backend';
        }
      }

      await new Promise((r) => setTimeout(r, 150));
    }

    return backendSeenAt ? 'backend' : 'none';
  }

  public async start(): Promise<void> {
    if (this.backendProcess) return;
    this.isStopping = false;

    // Проверяем: если бэкенд на порту 3001 уже запущен, переиспользуем его
    const existingHealth = await this.probeHttp('/api/health', 500);
    if (existingHealth.statusCode !== undefined) {
      console.log(`[CraftSphere] Бэкенд уже активен на ${this.getBaseUrl()}. Переиспользуем существующий инстанс.`);
      this.emitStatus('online');
      return;
    }

    this.emitStatus(this.crashCount > 0 ? 'restarting' : 'starting');

    const backendPath = resolveBackendPath();
    const entryFile = path.resolve(backendPath, 'dist/index.js');
    const resourcesPath = process.resourcesPath || '';

    const nodeModulesPaths = [
      resourcesPath ? path.resolve(resourcesPath, 'app.asar.unpacked/node_modules') : '',
      resourcesPath ? path.resolve(resourcesPath, 'app.asar/node_modules') : '',
      path.resolve(backendPath, 'node_modules'),
      path.resolve(backendPath, '../node_modules'),
      path.resolve(__dirname, '../../node_modules'),
      path.resolve(__dirname, '../../../node_modules'),
    ].filter((p) => Boolean(p) && fs.existsSync(p));

    const userDataDir = app.getPath('userData');
    const exeDir = path.dirname(process.execPath);
    const portableServerDir = path.join(exeDir, 'server');
    const devRootDir = path.resolve(backendPath, '../..');

    let workingDir = backendPath;
    let dataDir = userDataDir;
    let serverDir = path.join(userDataDir, 'server');

    if (app.isPackaged) {
      const canWriteExe = isDirWritable(exeDir);
      dataDir = canWriteExe ? exeDir : userDataDir;
      workingDir = dataDir;
      const portableWritable = isDirWritable(portableServerDir);
      serverDir = portableWritable ? portableServerDir : path.join(dataDir, 'server');
      if (!portableWritable && !fs.existsSync(serverDir) && fs.existsSync(portableServerDir)) {
        try {
          fs.cpSync(portableServerDir, serverDir, { recursive: true });
        } catch {}
      }
    } else {
      workingDir = fs.existsSync(path.join(devRootDir, 'package.json')) ? devRootDir : backendPath;
      dataDir = workingDir;
      serverDir = path.join(workingDir, 'server');
    }

    const commonEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PORT: String(this.port),
      CRAFTSPHERE_AUTH_TOKEN: this.authToken,
      CRAFTSPHERE_DATA_DIR: dataDir,
      CRAFTSPHERE_SERVER_DIR: serverDir,
    };

    if (fs.existsSync(entryFile)) {
      console.log('[CraftSphere] Запуск встроенного Fastify бэкенда через ELECTRON_RUN_AS_NODE:', entryFile);
      this.backendProcess = spawn(process.execPath, [entryFile], {
        cwd: workingDir,
        env: {
          ...commonEnv,
          ELECTRON_RUN_AS_NODE: '1',
          NODE_ENV: 'production',
          NODE_PATH: nodeModulesPaths.join(path.delimiter),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      this.backendProcess.on('error', (err) => {
        console.error('[Fastify FATAL] Ошибка запуска процесса бэкенда:', err);
        this.emitStatus('error');
      });
    } else if (this.isDev) {
      console.log('[CraftSphere Dev] Запуск бэкенда через tsx...');
      this.backendProcess = spawn(
        process.platform === 'win32' ? 'npx.cmd' : 'npx',
        ['tsx', 'src/index.ts'],
        {
          cwd: backendPath,
          env: {
            ...commonEnv,
            NODE_ENV: 'development',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );

      this.backendProcess.on('error', (err) => {
        console.error('[Fastify Dev FATAL] Ошибка запуска tsx:', err);
        this.emitStatus('error');
      });
    } else {
      console.error('[CraftSphere] Точка входа бэкенда не найдена:', entryFile);
      this.emitStatus('error');
      return;
    }

    if (this.backendProcess) {
      const proc = this.backendProcess;

      proc.stdout?.on('data', (data) => {
        process.stdout.write(`[Fastify] ${data}`);
      });

      proc.stderr?.on('data', (data) => {
        process.stderr.write(`[Fastify ERROR] ${data}`);
      });

      proc.on('exit', (code, signal) => {
        console.log(`[Fastify] Процесс бэкенда завершился с кодом: ${code}, сигнал: ${signal}`);
        if (this.backendProcess === proc) {
          this.backendProcess = null;
        }
        if (!this.isStopping && code !== 0 && this.crashCount < 2) {
          this.crashCount += 1;
          this.emitStatus('restarting');
          console.warn(`[Fastify] Аварийное завершение (попытка перезапуска ${this.crashCount}/2)...`);
          setTimeout(() => {
            if (!this.isStopping) {
              this.start().catch((e) => {
                console.error('[Fastify] Не удалось перезапустить:', e);
                this.emitStatus('error');
              });
            }
          }, 1500);
        } else if (!this.isStopping && code !== 0) {
          this.emitStatus('error');
        } else {
          this.emitStatus('offline');
        }
      });

      // Фоновая проверка готовности для своевременного события server:status-changed
      void this.waitForReady(15000).then((res) => {
        if (res === 'none' && !this.isStopping && this.backendProcess === proc) {
          this.emitStatus('error');
        }
      });
    }
  }

  public async gracefulStop(): Promise<void> {
    if (this.isStopping) return;
    this.isStopping = true;
    this.emitStatus('stopping');

    console.log('[CraftSphere] Остановка Minecraft и Fastify...');
    try {
      await this.requestMinecraftStop();
    } catch {}

    if (this.backendProcess && !this.backendProcess.killed) {
      const pid = this.backendProcess.pid;
      this.backendProcess.kill('SIGTERM');

      await new Promise((r) => setTimeout(r, 800));

      if (this.backendProcess && !this.backendProcess.killed) {
        if (process.platform === 'win32' && pid) {
          await new Promise<void>((resolve) => {
            const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f']);
            const timer = setTimeout(resolve, 1500);
            killer.on('exit', () => {
              clearTimeout(timer);
              resolve();
            });
            killer.on('error', () => {
              clearTimeout(timer);
              resolve();
            });
          });
        } else {
          this.backendProcess.kill('SIGKILL');
        }
      }
    }

    this.backendProcess = null;
    this.emitStatus('offline');
  }

  private requestMinecraftStop(): Promise<void> {
    return new Promise((resolve) => {
      const postData = JSON.stringify({});
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: this.port,
          path: '/api/server/stop',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData),
            'X-CraftSphere-Token': this.authToken,
          },
          timeout: 2000,
        },
        (res) => {
          res.resume();
          resolve();
        }
      );

      req.on('error', () => resolve());
      req.on('timeout', () => {
        req.destroy();
        resolve();
      });

      req.write(postData);
      req.end();
    });
  }
}
