import { app } from 'electron';
import { ChildProcess, spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import http from 'http';

function resolveBackendPath(isDev: boolean): string {
  const candidates = [
    path.resolve(process.resourcesPath || '', 'app/backend'),
    path.resolve(process.resourcesPath || '', 'app/packages/backend'),
    path.resolve(__dirname, '../backend'),
    path.resolve(__dirname, '../../backend'),
    path.resolve(__dirname, '../../../packages/backend'),
  ];
  if (isDev) {
    candidates.push('F:\\Projects\\craft-sphere-rust\\packages\\backend');
  }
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
  private isStopping: boolean = false;
  private crashCount: number = 0;

  constructor(private readonly isDev: boolean) {}

  public async start(): Promise<void> {
    if (this.backendProcess) return;
    this.isStopping = false;

    // Проверяем: если бэкенд на порту 3001 уже запущен, переиспользуем его
    try {
      const isUp = await new Promise<boolean>((res) => {
        const req = http.get(`http://127.0.0.1:${this.port}/api/server/state`, (r) => res(r.statusCode !== undefined));
        req.on('error', () => res(false));
        req.setTimeout(500, () => {
          req.destroy();
          res(false);
        });
      });
      if (isUp) {
        console.log(`[CraftSphere] Бэкенд уже активен на http://127.0.0.1:${this.port}. Переиспользуем существующий инстанс.`);
        return;
      }
    } catch {}

    const backendPath = resolveBackendPath(this.isDev);
    const entryFile = path.resolve(backendPath, 'dist/index.js');

    const nodeModulesPaths = [
      path.resolve(backendPath, 'node_modules'),
      path.resolve(backendPath, '../node_modules'),
      path.resolve(__dirname, '../../node_modules'),
      path.resolve(__dirname, '../../../node_modules'),
    ].filter((p) => fs.existsSync(p));

    const userDataDir = app.getPath('userData');
    const exeDir = path.dirname(process.execPath);
    const portableServerDir = path.join(exeDir, 'server');
    const devRootDir = path.resolve(backendPath, '../..');

    let workingDir = backendPath;
    let dataDir = userDataDir;
    let serverDir = path.join(userDataDir, 'server');

    if (app.isPackaged) {
      const canWriteExe = isDirWritable(exeDir);
      workingDir = canWriteExe ? exeDir : userDataDir;
      dataDir = canWriteExe ? exeDir : userDataDir;
      serverDir = isDirWritable(portableServerDir)
        ? portableServerDir
        : path.join(dataDir, 'server');
      if (!fs.existsSync(serverDir) && fs.existsSync(portableServerDir)) {
        try {
          fs.cpSync(portableServerDir, serverDir, { recursive: true });
        } catch {}
      }
    } else {
      workingDir = fs.existsSync(path.join(devRootDir, 'package.json')) ? devRootDir : backendPath;
      dataDir = workingDir;
      serverDir = path.join(workingDir, 'server');
    }

    if (fs.existsSync(entryFile)) {
      console.log('[CraftSphere] Запуск встроенного Fastify бэкенда через ELECTRON_RUN_AS_NODE:', entryFile);
      this.backendProcess = spawn(process.execPath, [entryFile], {
        cwd: workingDir,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          PORT: String(this.port),
          NODE_ENV: 'production',
          NODE_PATH: nodeModulesPaths.join(path.delimiter),
          CRAFTSPHERE_DATA_DIR: dataDir,
          CRAFTSPHERE_SERVER_DIR: serverDir,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      this.backendProcess.on('error', (err) => {
        console.error('[Fastify FATAL] Ошибка запуска процесса бэкенда:', err);
      });
    } else if (this.isDev) {
      console.log('[CraftSphere Dev] Запуск бэкенда через tsx...');
      this.backendProcess = spawn(
        process.platform === 'win32' ? 'npx.cmd' : 'npx',
        ['tsx', 'src/index.ts'],
        {
          cwd: backendPath,
          env: {
            ...process.env,
            PORT: String(this.port),
            NODE_ENV: 'development',
            CRAFTSPHERE_DATA_DIR: dataDir,
            CRAFTSPHERE_SERVER_DIR: serverDir,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
    }

    if (this.backendProcess) {
      this.backendProcess.stdout?.on('data', (data) => {
        process.stdout.write(`[Fastify] ${data}`);
      });

      this.backendProcess.stderr?.on('data', (data) => {
        process.stderr.write(`[Fastify ERROR] ${data}`);
      });

      this.backendProcess.on('exit', (code, signal) => {
        console.log(`[Fastify] Процесс бэкенда завершился с кодом: ${code}, сигнал: ${signal}`);
        this.backendProcess = null;
        if (!this.isStopping && code !== 0 && this.crashCount < 2) {
          this.crashCount += 1;
          console.warn(`[Fastify] Аварийное завершение (попытка перезапуска ${this.crashCount}/2)...`);
          setTimeout(() => {
            if (!this.isStopping) {
              this.start().catch((e) => console.error('[Fastify] Не удалось перезапустить:', e));
            }
          }, 1500);
        }
      });
    }
  }

  public async gracefulStop(): Promise<void> {
    if (this.isStopping) return;
    this.isStopping = true;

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
          },
          timeout: 2000,
        },
        () => resolve()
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
