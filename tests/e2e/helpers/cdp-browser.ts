import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';

export interface CdpBrowserOptions {
  width?: number;
  height?: number;
  deviceScaleFactor?: number;
  executablePath?: string;
  startupTimeoutMs?: number;
  commandTimeoutMs?: number;
}

export interface DOMRectJSON {
  x: number;
  y: number;
  width: number;
  height: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function findBrowserExecutable(preferredPath?: string): string {
  const candidates: string[] = [];
  if (preferredPath) candidates.push(preferredPath);
  if (process.env.CDP_BROWSER_PATH) candidates.push(process.env.CDP_BROWSER_PATH);

  if (process.platform === 'win32') {
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

    candidates.push(
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium'
    );
  } else {
    candidates.push(
      '/usr/bin/microsoft-edge',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser'
    );
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `CdpBrowser: no Edge or Chrome executable found. Checked: ${candidates.join(', ')}`
  );
}

function serializePreloadValue(val: unknown): string {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return JSON.stringify(val);
  }
  if (typeof val === 'function') {
    let fnStr = val.toString().trim();
    // Convert object method shorthand (e.g., "async foo(a) { ... }" or "foo(a) { ... }")
    // into a valid function expression so it can sit after "key: ..." in an object literal.
    if (!fnStr.startsWith('function') && !fnStr.startsWith('async function')) {
      const braceIdx = fnStr.indexOf('{');
      const arrowIdx = fnStr.indexOf('=>');
      const hasArrowHeader = arrowIdx !== -1 && (braceIdx === -1 || arrowIdx < braceIdx);
      if (!hasArrowHeader) {
        fnStr = fnStr.replace(/^(async\s+)?([a-zA-Z_$][\w$]*)\s*\(/, '$1function (');
      }
    }
    return fnStr;
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => serializePreloadValue(item)).join(', ')}]`;
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>).map(
      ([k, v]) => `${JSON.stringify(k)}: ${serializePreloadValue(v)}`
    );
    return `{ ${entries.join(', ')} }`;
  }
  return 'undefined';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface PendingRpc {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class CdpBrowser {
  private readonly proc: ChildProcess;
  private readonly userDataDir: string;
  private readonly ws: WebSocket;
  private readonly commandTimeoutMs: number;
  private readonly pending = new Map<number, PendingRpc>();
  private readonly eventListeners = new Map<string, Set<(params: any) => void>>();

  private nextId = 1;
  private sessionId = '';
  private closed = false;

  private constructor(params: {
    proc: ChildProcess;
    userDataDir: string;
    ws: WebSocket;
    commandTimeoutMs: number;
  }) {
    this.proc = params.proc;
    this.userDataDir = params.userDataDir;
    this.ws = params.ws;
    this.commandTimeoutMs = params.commandTimeoutMs;

    this.ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.error) {
              entry.reject(new Error(`CDP error (${msg.error.code}): ${msg.error.message}`));
            } else {
              entry.resolve(msg.result);
            }
          }
          return;
        }
        if (typeof msg.method === 'string') {
          const listeners = this.eventListeners.get(msg.method);
          if (listeners) {
            for (const fn of Array.from(listeners)) {
              fn(msg.params);
            }
          }
        }
      } catch {
        // Ignore malformed CDP frames
      }
    });
  }

  public static async launch(options: CdpBrowserOptions = {}): Promise<CdpBrowser> {
    const executable = findBrowserExecutable(options.executablePath);
    const width = options.width ?? 1280;
    const height = options.height ?? 800;
    const startupTimeoutMs = options.startupTimeoutMs ?? 15_000;
    const commandTimeoutMs = options.commandTimeoutMs ?? 10_000;
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-cdp-'));

    const args = [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-extensions',
      '--disable-background-networking',
      `--window-size=${width},${height}`,
      'about:blank',
    ];

    const proc = spawn(executable, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stderrLines: string[] = [];
    let wsEndpoint: string | null = null;
    let earlyExit: number | null = null;

    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrLines.push(text);
      const match = text.match(/DevTools listening on (ws:\/\/[^\s]+)/i);
      if (match) {
        wsEndpoint = match[1].trim();
      }
    });
    proc.once('exit', (code) => {
      earlyExit = code ?? -1;
    });

    try {
      const deadline = Date.now() + startupTimeoutMs;
      const activePortFile = path.join(userDataDir, 'DevToolsActivePort');

      while (!wsEndpoint && Date.now() < deadline) {
        if (earlyExit !== null) {
          throw new Error(
            `CdpBrowser: browser exited early (code=${earlyExit}): ${stderrLines.join('')}`
          );
        }
        if (fs.existsSync(activePortFile)) {
          try {
            const lines = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
            if (lines.length >= 2) {
              const port = lines[0].trim();
              const wsPath = lines[1].trim();
              if (port && wsPath) {
                wsEndpoint = `ws://127.0.0.1:${port}${wsPath.startsWith('/') ? '' : '/'}${wsPath}`;
                break;
              }
            }
          } catch {
            // File may still be flushing
          }
        }
        await sleep(50);
      }

      if (!wsEndpoint) {
        throw new Error(
          `CdpBrowser: timed out waiting for DevTools WebSocket URL.\nstderr: ${stderrLines.join('')}`
        );
      }

      const ws = new WebSocket(wsEndpoint);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`CdpBrowser: WebSocket connect timeout (${wsEndpoint})`)),
          startupTimeoutMs
        );
        timer.unref();
        ws.addEventListener('open', () => {
          clearTimeout(timer);
          resolve();
        });
        ws.addEventListener('error', (ev) => {
          clearTimeout(timer);
          reject(new Error(`CdpBrowser: WebSocket error connecting to ${wsEndpoint}: ${String(ev)}`));
        });
      });

      const browser = new CdpBrowser({
        proc,
        userDataDir,
        ws,
        commandTimeoutMs,
      });

      await browser.attachInitialPage();
      if (options.width || options.height || options.deviceScaleFactor) {
        await browser.setViewport(width, height, options.deviceScaleFactor ?? 1);
      }

      return browser;
    } catch (err) {
      await CdpBrowser.forceCleanupProcessAndDir(proc, userDataDir);
      throw err;
    }
  }

  private static async forceCleanupProcessAndDir(
    proc: ChildProcess,
    userDataDir: string
  ): Promise<void> {
    if (proc.exitCode === null && proc.signalCode === null) {
      const pid = proc.pid;
      const exitWait = new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 2500);
        t.unref();
        proc.once('exit', () => {
          clearTimeout(t);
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
            proc.kill('SIGKILL');
          } catch {
            // Ignore
          }
        }
      } else {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
      await exitWait;
    }

    if (fs.existsSync(userDataDir)) {
      try {
        fs.rmSync(userDataDir, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 200,
        });
      } catch {
        // Best-effort cleanup
      }
    }
  }

  private send<T = any>(
    method: string,
    params: Record<string, any> = {},
    sessionId?: string
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error(`CdpBrowser is closed (attempted ${method})`));
    }
    const id = this.nextId++;
    const payload: Record<string, any> = { id, method, params };
    if (sessionId) {
      payload.sessionId = sessionId;
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out after ${this.commandTimeoutMs}ms: ${method}`));
      }, this.commandTimeoutMs);
      timer.unref();

      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify(payload));
    });
  }

  private onceEvent(method: string, timeoutMs: number): Promise<any> {
    return new Promise((resolve, reject) => {
      let set = this.eventListeners.get(method);
      if (!set) {
        set = new Set();
        this.eventListeners.set(method, set);
      }

      const timer = setTimeout(() => {
        set!.delete(handler);
        reject(new Error(`CDP event timed out after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      timer.unref();

      const handler = (params: any) => {
        clearTimeout(timer);
        set!.delete(handler);
        resolve(params);
      };
      set.add(handler);
    });
  }

  private async attachInitialPage(): Promise<void> {
    const targetsRes = await this.send<{ targetInfos: Array<{ targetId: string; type: string }> }>(
      'Target.getTargets'
    );
    let pageTarget = targetsRes.targetInfos.find((t) => t.type === 'page');
    if (!pageTarget) {
      const created = await this.send<{ targetId: string }>('Target.createTarget', {
        url: 'about:blank',
      });
      pageTarget = { targetId: created.targetId, type: 'page' };
    }

    const attached = await this.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId: pageTarget.targetId,
      flatten: true,
    });
    this.sessionId = attached.sessionId;

    await this.send('Page.enable', {}, this.sessionId);
    await this.send('Runtime.enable', {}, this.sessionId);
    await this.send('DOM.enable', {}, this.sessionId);
  }

  public async setViewport(
    width: number,
    height: number,
    deviceScaleFactor = 1
  ): Promise<void> {
    await this.send(
      'Emulation.setDeviceMetricsOverride',
      {
        width,
        height,
        deviceScaleFactor,
        mobile: false,
      },
      this.sessionId
    );
  }

  public async goto(url: string, opts: { timeoutMs?: number } = {}): Promise<void> {
    const timeoutMs = opts.timeoutMs ?? 15_000;
    const loadPromise = this.onceEvent('Page.loadEventFired', timeoutMs);

    const nav = await this.send<{ errorText?: string }>(
      'Page.navigate',
      { url },
      this.sessionId
    );
    if (nav.errorText) {
      loadPromise.catch(() => {});
      throw new Error(`CdpBrowser.goto(${url}) failed: ${nav.errorText}`);
    }

    await loadPromise;

    const deadline = Date.now() + Math.min(timeoutMs, 5000);
    while (Date.now() < deadline) {
      const ready = await this.evaluate<string>('document.readyState');
      if (ready === 'complete' || ready === 'interactive') break;
      await sleep(30);
    }
  }

  public async evaluate<T = any>(
    exprOrFn: string | ((...args: any[]) => T | Promise<T>),
    ...args: any[]
  ): Promise<T> {
    let expression: string;
    if (typeof exprOrFn === 'function') {
      const serializedArgs = args.map((a) => JSON.stringify(a)).join(', ');
      expression = `(${exprOrFn.toString()})(${serializedArgs})`;
    } else {
      expression = exprOrFn;
    }

    const res = await this.send<{
      result: { value?: T; type: string; description?: string };
      exceptionDetails?: {
        text?: string;
        exception?: { description?: string; value?: any };
      };
    }>(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
      this.sessionId
    );

    if (res.exceptionDetails) {
      const detail =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Unknown JS evaluation exception';
      throw new Error(`CdpBrowser.evaluate failed: ${detail}`);
    }

    return res.result.value as T;
  }

  public async waitForSelector(selector: string, timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = await this.evaluate<boolean>(
        (sel) => Boolean(document.querySelector(sel)),
        selector
      );
      if (found) return;
      await sleep(50);
    }
    throw new Error(`CdpBrowser.waitForSelector("${selector}") timed out after ${timeoutMs}ms`);
  }

  public async getBoundingRect(selector: string): Promise<DOMRectJSON> {
    await this.waitForSelector(selector);
    const rect = await this.evaluate<DOMRectJSON | null>((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        left: r.left,
      };
    }, selector);

    if (!rect) {
      throw new Error(`CdpBrowser.getBoundingRect: element not found for "${selector}"`);
    }
    return rect;
  }

  public async getComputedStyles(
    selector: string,
    props: string[]
  ): Promise<Record<string, string>> {
    await this.waitForSelector(selector);
    const result = await this.evaluate<Record<string, string> | null>(
      (sel, propList) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const style = window.getComputedStyle(el);
        const out: Record<string, string> = {};
        for (const prop of propList as string[]) {
          const kebab = prop.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
          out[prop] = style.getPropertyValue(kebab) || (style as any)[prop] || '';
        }
        return out;
      },
      selector,
      props
    );

    if (!result) {
      throw new Error(`CdpBrowser.getComputedStyles: element not found for "${selector}"`);
    }
    return result;
  }

  public async click(selector: string): Promise<void> {
    await this.waitForSelector(selector);
    const center = await this.evaluate<{ x: number; y: number; width: number; height: number } | null>(
      (sel) => {
        const el = document.querySelector(sel) as HTMLElement | null;
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return {
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
          width: r.width,
          height: r.height,
        };
      },
      selector
    );

    if (!center || center.width <= 0 || center.height <= 0) {
      throw new Error(`CdpBrowser.click("${selector}"): element has zero bounding rect`);
    }

    await this.send(
      'Input.dispatchMouseEvent',
      { type: 'mouseMoved', x: center.x, y: center.y },
      this.sessionId
    );
    await this.send(
      'Input.dispatchMouseEvent',
      { type: 'mousePressed', x: center.x, y: center.y, button: 'left', clickCount: 1 },
      this.sessionId
    );
    await this.send(
      'Input.dispatchMouseEvent',
      { type: 'mouseReleased', x: center.x, y: center.y, button: 'left', clickCount: 1 },
      this.sessionId
    );
  }

  public async type(
    selector: string,
    text: string,
    opts: { clear?: boolean } = {}
  ): Promise<void> {
    await this.click(selector);
    await this.evaluate((sel) => {
      const el = document.querySelector(sel) as HTMLElement | null;
      el?.focus();
    }, selector);

    if (opts.clear !== false) {
      await this.send(
        'Input.dispatchKeyEvent',
        {
          type: 'keyDown',
          modifiers: 2, // Ctrl
          key: 'a',
          code: 'KeyA',
          windowsVirtualKeyCode: 65,
        },
        this.sessionId
      );
      await this.send(
        'Input.dispatchKeyEvent',
        {
          type: 'keyUp',
          modifiers: 2,
          key: 'a',
          code: 'KeyA',
          windowsVirtualKeyCode: 65,
        },
        this.sessionId
      );
      await this.send(
        'Input.dispatchKeyEvent',
        {
          type: 'keyDown',
          key: 'Backspace',
          code: 'Backspace',
          windowsVirtualKeyCode: 8,
        },
        this.sessionId
      );
      await this.send(
        'Input.dispatchKeyEvent',
        {
          type: 'keyUp',
          key: 'Backspace',
          code: 'Backspace',
          windowsVirtualKeyCode: 8,
        },
        this.sessionId
      );
    }

    if (text.length > 0) {
      await this.send('Input.insertText', { text }, this.sessionId);
    }
  }

  public async injectPreloadMock(
    mockObj: Record<string, any> | string,
    targetGlobals: string[] = ['electronAPI', 'craftSphere']
  ): Promise<void> {
    const objExpr = typeof mockObj === 'string' ? mockObj : serializePreloadValue(mockObj);
    const assignments = targetGlobals
      .map(
        (name) =>
          `window[${JSON.stringify(name)}] = Object.assign(window[${JSON.stringify(name)}] || {}, __csMock);`
      )
      .join('\n');

    const source = `(() => {\n  try {\n    const __csMock = ${objExpr};\n    ${assignments}\n  } catch (e) {\n    console.error('[CdpBrowser preload mock error]', e);\n  }\n})();`;

    await this.send('Page.addScriptToEvaluateOnNewDocument', { source }, this.sessionId);
    await this.evaluate(source);
  }

  public async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CdpBrowser closed'));
      this.pending.delete(id);
    }
    this.eventListeners.clear();

    try {
      if (this.ws.readyState === WebSocket.OPEN) {
        await Promise.race([
          new Promise<void>((resolve) => {
            const id = this.nextId++;
            this.ws.send(JSON.stringify({ id, method: 'Browser.close', params: {} }));
            const t = setTimeout(resolve, 500);
            t.unref();
          }),
          sleep(500),
        ]);
      }
    } catch {
      // Ignore during shutdown
    }

    try {
      this.ws.close();
    } catch {
      // Ignore
    }

    await CdpBrowser.forceCleanupProcessAndDir(this.proc, this.userDataDir);
  }
}

export async function launchCdpBrowser(options: CdpBrowserOptions = {}): Promise<CdpBrowser> {
  return CdpBrowser.launch(options);
}
