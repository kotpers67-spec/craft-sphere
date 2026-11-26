import { execFile } from 'node:child_process';
import util from 'node:util';
import path from 'node:path';
import fs from 'node:fs';

const execFileAsync = util.promisify(execFile);

const TASK_NAME = 'CraftSphere-Server-Autostart';

export class AutostartManager {
  private configPath: string;

  constructor(private appRootDir: string) {
    this.configPath = path.join(appRootDir, 'autostart.json');
  }

  public getAutostartConfig(): { enabled: boolean; serverIds: string[] } {
    if (!fs.existsSync(this.configPath)) {
      return { enabled: false, serverIds: [] };
    }
    try {
      const data = fs.readFileSync(this.configPath, 'utf8');
      return JSON.parse(data);
    } catch {
      return { enabled: false, serverIds: [] };
    }
  }

  public saveAutostartConfig(enabled: boolean, serverIds: string[]): void {
    try {
      fs.writeFileSync(this.configPath, JSON.stringify({ enabled, serverIds }, null, 2), 'utf8');
    } catch (err) {
      console.error('[AutostartManager] Сбой сохранения конфигурации:', err);
    }
  }

  public async isTaskRegistered(): Promise<boolean> {
    if (process.platform !== 'win32') return false;
    try {
      const { stdout } = await execFileAsync('schtasks', ['/query', '/tn', TASK_NAME, '/fo', 'CSV', '/nh']);
      return Boolean(stdout && stdout.includes(TASK_NAME));
    } catch {
      return false;
    }
  }

  public async setWindowsAutostart(enabled: boolean, exePath?: string): Promise<{ success: boolean; message: string }> {
    if (process.platform !== 'win32') {
      return { success: false, message: 'Автозапуск доступен только в среде Windows.' };
    }

    const targetExe = exePath || path.resolve(this.appRootDir, 'CraftSphere.exe');

    if (enabled) {
      try {
        await execFileAsync('schtasks', [
          '/create',
          '/tn', TASK_NAME,
          '/tr', `"${targetExe}" --headless`,
          '/sc', 'onlogon',
          '/rl', 'limited',
          '/f',
        ]);
        return { success: true, message: 'Автозапуск серверов в фоне успешно зарегистрирован в Планировщике Windows.' };
      } catch (err: any) {
        return { success: false, message: `Ошибка создания задачи автозапуска: ${err?.message || err}` };
      }
    } else {
      try {
        await execFileAsync('schtasks', ['/delete', '/tn', TASK_NAME, '/f']);
        return { success: true, message: 'Задача автозапуска успешно удалена из Планировщика Windows.' };
      } catch {
        return { success: true, message: 'Задача автозапуска отключена.' };
      }
    }
  }
}
