import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';

export interface BackendHarnessOptions {
  /** External backend URL override (defaults to process.env.BACKEND_URL). */
  backendUrl?: string;
  /** Explicit port to bind (defaults to an ephemeral 127.0.0.1:0 probe). */
  port?: number;
  /** Optional custom entry point script (useful for harness self-testing). */
  entryPoint?: string;
  /** Force running packages/backend/src/index.ts via tsx instead of dist/index.js. */
  preferSourceTsx?: boolean;
  /** Allow child process to bind to a port other than the requested one. */
  allowPortFallback?: boolean;
  /** Seed AppSettings JSON inside isolated dataDir / APPDATA before spawn. */
  seedSettings?: Record<string, any>;
  /** Seed servers.json array inside isolated dataDir before spawn. */
  seedServers?: any[];
  /** Custom callback to seed files into the isolated serverDir. */
  seedServerFixture?: (serverDir: string) => void;
  /** Custom callback to seed files into the isolated dataDir. */
  seedDataFiles?: (dataDir: string) => void;
  /** Additional environment variables (e.g. mock API URLs) passed to the backend child. */
  env?: Record<string, string>;
  /** Health check timeout in milliseconds (default: 15000). */
  startupTimeoutMs?: number;
}

export interface IsolatedBackend {
  baseUrl: string;
  wsUrl: string;
  dataDir: string;
  serverDir: string;
  appDataDir: string;
  isExternal: boolean;
  close: () => Promise<void>;
  stop: () => Promise<void>;
  getLogs: () => string[];
}

function normalizeHttpUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function toWsUrl(httpUrl: string): string {
  const normalized = normalizeHttpUrl(httpUrl);
  if (normalized.startsWith('https://')) {
    return `wss://${normalized.slice('https://'.length)}/ws`;
  }
  if (normalized.startsWith('http://')) {
    return `ws://${normalized.slice('http://'.length)}/ws`;
  }
  return `ws://${normalized}/ws`;
}

async function probeEphemeralPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to probe ephemeral TCP port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

async function checkBackendHealth(baseUrl: string): Promise<boolean> {
  const endpoints = ['/api/health', '/api/server/state'];
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        signal: AbortSignal.timeout(1500),
      });
      if (endpoint === '/api/health') {
        if (res.status === 200) return true;
      } else if (res.ok) {
        return true;
      }
    } catch {
      // Ignore transient connection errors during startup polling
    }
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class BackendHarness implements IsolatedBackend {
  public readonly baseUrl: string;
  public readonly wsUrl: string;
  public readonly dataDir: string;
  public readonly serverDir: string;
  public readonly appDataDir: string;
  public readonly isExternal: boolean;

  private readonly rootTemp: string | null;
  private readonly child: ChildProcess | null;
  private readonly logs: string[];
  private stopped = false;

  private constructor(params: {
    baseUrl: string;
    dataDir: string;
    serverDir: string;
    appDataDir: string;
    isExternal: boolean;
    rootTemp: string | null;
    child: ChildProcess | null;
    logs: string[];
  }) {
    this.baseUrl = params.baseUrl;
    this.wsUrl = toWsUrl(params.baseUrl);
    this.dataDir = params.dataDir;
    this.serverDir = params.serverDir;
    this.appDataDir = params.appDataDir;
    this.isExternal = params.isExternal;
    this.rootTemp = params.rootTemp;
    this.child = params.child;
    this.logs = params.logs;
  }

  public static async start(options: BackendHarnessOptions = {}): Promise<BackendHarness> {
    const startupTimeoutMs = options.startupTimeoutMs ?? 15_000;
    const externalUrl = options.backendUrl ?? process.env.BACKEND_URL;

    if (externalUrl && externalUrl.trim().length > 0) {
      const baseUrl = normalizeHttpUrl(externalUrl);
      const deadline = Date.now() + startupTimeoutMs;
      let reachable = false;

      while (Date.now() < deadline) {
        if (await checkBackendHealth(baseUrl)) {
          reachable = true;
          break;
        }
        await sleep(150);
      }

      if (!reachable) {
        throw new Error(
          `BackendHarness: external BACKEND_URL (${baseUrl}) did not respond on /api/health within ${startupTimeoutMs}ms`
        );
      }

      return new BackendHarness({
        baseUrl,
        dataDir: '',
        serverDir: '',
        appDataDir: '',
        isExternal: true,
        rootTemp: null,
        child: null,
        logs: [`Attached to external backend: ${baseUrl}`],
      });
    }

    const port = options.port ?? (await probeEphemeralPort());
    const rootTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-e2e-be-'));
    const dataDir = path.join(rootTemp, 'data');
    const serverDir = path.join(dataDir, 'server');
    const appDataDir = path.join(rootTemp, 'appdata');
    const localAppDataDir = path.join(rootTemp, 'localappdata');
    const programDataDir = path.join(rootTemp, 'programdata');

    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(serverDir, { recursive: true });
    fs.mkdirSync(appDataDir, { recursive: true });
    fs.mkdirSync(localAppDataDir, { recursive: true });
    fs.mkdirSync(programDataDir, { recursive: true });

    // Pre-seed server.properties + eula.txt so resolveServerDir() always selects isolated serverDir
    fs.writeFileSync(
      path.join(serverDir, 'server.properties'),
      'server-port=25565\nmotd=CraftSphere Isolated E2E\nlevel-name=world\nonline-mode=false\n',
      'utf8'
    );
    fs.writeFileSync(path.join(serverDir, 'eula.txt'), 'eula=true\n', 'utf8');

    // Pre-seed servers.json so backend never falls back to repo-root servers.json
    const seededServers = options.seedServers ?? [];
    fs.writeFileSync(
      path.join(dataDir, 'servers.json'),
      JSON.stringify(seededServers, null, 2),
      'utf8'
    );

    if (options.seedSettings) {
      const settingsJson = JSON.stringify(options.seedSettings, null, 2);
      fs.writeFileSync(path.join(dataDir, 'settings.json'), settingsJson, 'utf8');
      const appSettingsDir = path.join(appDataDir, 'CraftSphere');
      fs.mkdirSync(appSettingsDir, { recursive: true });
      fs.writeFileSync(path.join(appSettingsDir, 'settings.json'), settingsJson, 'utf8');
    }

    if (options.seedServerFixture) {
      options.seedServerFixture(serverDir);
    }
    if (options.seedDataFiles) {
      options.seedDataFiles(dataDir);
    }

    const repoRoot = path.resolve(import.meta.dirname, '../../..');
    const distEntry = path.join(repoRoot, 'packages', 'backend', 'dist', 'index.js');
    const srcEntry = path.join(repoRoot, 'packages', 'backend', 'src', 'index.ts');
    const tsxCli = path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');

    let command = process.execPath;
    let args: string[];
    let useShell = false;

    if (options.entryPoint) {
      const resolvedEntry = path.resolve(options.entryPoint);
      if (/\.(ts|mts|cts)$/i.test(resolvedEntry)) {
        if (fs.existsSync(tsxCli)) {
          args = [tsxCli, resolvedEntry];
        } else {
          command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
          args = ['tsx', resolvedEntry];
          useShell = process.platform === 'win32';
        }
      } else {
        args = [resolvedEntry];
      }
    } else if (!options.preferSourceTsx && fs.existsSync(distEntry)) {
      args = [distEntry];
    } else if (fs.existsSync(tsxCli)) {
      args = [tsxCli, srcEntry];
    } else {
      command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
      args = ['tsx', srcEntry];
      useShell = process.platform === 'win32';
    }

    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      PORT: String(port),
      CRAFTSPHERE_PORT: String(port),
      CRAFTSPHERE_DATA_DIR: dataDir,
      CRAFTSPHERE_SERVER_DIR: serverDir,
      APPDATA: appDataDir,
      LOCALAPPDATA: localAppDataDir,
      ProgramData: programDataDir,
      HEADLESS: '1',
      CRAFTSPHERE_ALLOW_LOCAL_DOWNLOADS: '1',
      NODE_ENV: 'test',
      ...options.env,
    };
    delete childEnv.BACKEND_URL;

    const child = spawn(command, args, {
      cwd: dataDir,
      env: childEnv,
      windowsHide: true,
      shell: useShell,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const logs: string[] = [];
    let earlyExitInfo: { code: number | null; signal: NodeJS.Signals | null } | null = null;
    let mismatchedPort: number | null = null;

    const handleLogChunk = (prefix: string, chunk: Buffer) => {
      const text = chunk.toString('utf8');
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trimEnd();
        if (!line) continue;
        logs.push(`${prefix}${line}`);
        const portMatch = line.match(/https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)/i);
        if (portMatch) {
          const boundPort = Number(portMatch[1]);
          if (Number.isInteger(boundPort) && boundPort !== port) {
            mismatchedPort = boundPort;
          }
        }
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => handleLogChunk('[stdout] ', chunk));
    child.stderr?.on('data', (chunk: Buffer) => handleLogChunk('[stderr] ', chunk));
    child.once('exit', (code, signal) => {
      earlyExitInfo = { code, signal };
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    const harness = new BackendHarness({
      baseUrl,
      dataDir,
      serverDir,
      appDataDir,
      isExternal: false,
      rootTemp,
      child,
      logs,
    });

    const deadline = Date.now() + startupTimeoutMs;
    try {
      while (Date.now() < deadline) {
        if (earlyExitInfo) {
          throw new Error(
            `BackendHarness: child exited early (code=${earlyExitInfo.code}, signal=${earlyExitInfo.signal}) before ${baseUrl}/api/health became ready.\nLogs:\n${logs.slice(-25).join('\n')}`
          );
        }

        if (mismatchedPort !== null && !options.allowPortFallback) {
          throw new Error(
            `BackendHarness: child bound to port ${mismatchedPort} instead of requested ephemeral port ${port}. Refusing to attach to wrong port.\nLogs:\n${logs.slice(-25).join('\n')}`
          );
        }

        try {
          const res = await fetch(`${baseUrl}/api/health`, {
            signal: AbortSignal.timeout(1000),
          });
          if (res.status === 200) {
            return harness;
          }
        } catch {
          // Still starting up
        }

        await sleep(100);
      }

      throw new Error(
        `BackendHarness: timed out after ${startupTimeoutMs}ms waiting for GET ${baseUrl}/api/health -> 200.\nLogs:\n${logs.slice(-25).join('\n')}`
      );
    } catch (err) {
      await harness.stop();
      throw err;
    }
  }

  public getLogs(): string[] {
    return [...this.logs];
  }

  public async close(): Promise<void> {
    return this.stop();
  }

  public async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;

    if (this.isExternal) {
      return;
    }

    if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
      const pid = this.child.pid;
      const exitPromise = new Promise<void>((resolve) => {
        if (!this.child || this.child.exitCode !== null || this.child.signalCode !== null) {
          resolve();
          return;
        }
        const timer = setTimeout(resolve, 3000);
        timer.unref();
        this.child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });

      if (process.platform === 'win32' && pid) {
        try {
          execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
        } catch {
          try {
            this.child.kill('SIGKILL');
          } catch {
            // Process may have already exited
          }
        }
      } else {
        try {
          this.child.kill('SIGTERM');
        } catch {
          // Ignore
        }
        const quickWait = await Promise.race([
          exitPromise.then(() => true),
          sleep(1500).then(() => false),
        ]);
        if (!quickWait) {
          try {
            this.child.kill('SIGKILL');
          } catch {
            // Ignore
          }
        }
      }

      await exitPromise;
    }

    if (this.rootTemp && fs.existsSync(this.rootTemp)) {
      try {
        fs.rmSync(this.rootTemp, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 150,
        });
      } catch {
        // Best-effort cleanup after retries on Windows
      }
    }
  }
}

export async function startIsolatedBackend(
  options: BackendHarnessOptions = {}
): Promise<BackendHarness> {
  return BackendHarness.start(options);
}
