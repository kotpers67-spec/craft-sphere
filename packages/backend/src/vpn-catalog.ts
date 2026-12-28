import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { VpnProviderInfo } from '@craft-sphere/shared';
import { detectVpnAdapters } from './upnp-client.js';
import { validateDownloadUrl, validateResolvedDownloadUrl } from './security-validator.js';

const execFileAsync = promisify(execFile);
const MAX_REDIRECTS = 6;
const USER_AGENT = 'CraftSphere/1.5.0';

export interface VpnInstallProgress {
  id: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  status: 'idle' | 'downloading' | 'installing' | 'completed' | 'error';
  message?: string;
}

interface VpnCatalogDef {
  id: string;
  name: string;
  providerMatch: string;
  description: string;
  requiresRegistration: boolean;
  bundledInSetup: boolean;
  downloadUrl: string;
  websiteUrl: string;
  fileName: string;
  expectedSha256?: string;
  exeCandidates: string[];
}

const VPN_CATALOG: VpnCatalogDef[] = [
  {
    id: 'radmin',
    name: 'Radmin VPN',
    providerMatch: 'Radmin VPN',
    description: 'Базовый VPN без регистрации и лимита игроков (вшит в установщик).',
    requiresRegistration: false,
    bundledInSetup: true,
    downloadUrl: 'https://download.radmin-vpn.com/download/files/Radmin_VPN_1.4.4642.1.exe',
    websiteUrl: 'https://www.radmin-vpn.com/',
    fileName: 'RadminVPN.exe',
    exeCandidates: ['C:\\Program Files (x86)\\Radmin VPN\\RvControlSvc.exe', 'C:\\Program Files (x86)\\Radmin VPN\\RadminVPN.exe'],
  },
  {
    id: 'zerotier',
    name: 'ZeroTier',
    providerMatch: 'ZeroTier',
    description: 'Кроссплатформенный VLAN с обходом CGNAT и бесплатным тарифом.',
    requiresRegistration: true,
    bundledInSetup: false,
    downloadUrl: 'https://download.zerotier.com/dist/ZeroTier%20One.msi',
    websiteUrl: 'https://www.zerotier.com/download/',
    fileName: 'ZeroTierOne.msi',
    exeCandidates: ['C:\\Program Files (x86)\\ZeroTier\\One\\zerotier-one_x64.exe', 'C:\\Program Files\\ZeroTier\\One\\zerotier-one_x64.exe'],
  },
  {
    id: 'tailscale',
    name: 'Tailscale',
    providerMatch: 'Tailscale',
    description: 'Mesh-VPN на базе WireGuard с низкой задержкой.',
    requiresRegistration: true,
    bundledInSetup: false,
    downloadUrl: 'https://pkgs.tailscale.com/stable/tailscale-setup-latest-amd64.msi',
    websiteUrl: 'https://tailscale.com/download',
    fileName: 'tailscale-setup-latest-amd64.msi',
    exeCandidates: ['C:\\Program Files\\Tailscale\\tailscale-ipn.exe'],
  },
  {
    id: 'hamachi',
    name: 'Hamachi (LogMeIn)',
    providerMatch: 'Hamachi',
    description: 'Классическая виртуальная LAN-сеть (до 5 устройств бесплатно).',
    requiresRegistration: true,
    bundledInSetup: false,
    downloadUrl: 'https://vpn.net/installers/logmein-hamachi.msi',
    websiteUrl: 'https://vpn.net/',
    fileName: 'logmein-hamachi.msi',
    exeCandidates: ['C:\\Program Files (x86)\\LogMeIn Hamachi\\x64\\hamachi-2-ui.exe', 'C:\\Program Files (x86)\\LogMeIn Hamachi\\hamachi-2-ui.exe'],
  },
  {
    id: 'netbird',
    name: 'NetBird',
    providerMatch: 'NetBird',
    description: 'Открытый mesh-VPN на базе WireGuard для частной сети.',
    requiresRegistration: true,
    bundledInSetup: false,
    downloadUrl: 'https://pkgs.netbird.io/windows/x64',
    websiteUrl: 'https://netbird.io/download',
    fileName: 'netbird_installer.exe',
    exeCandidates: ['C:\\Program Files\\NetBird\\netbird-ui.exe'],
  },
  {
    id: 'nordvpn',
    name: 'NordVPN (Meshnet)',
    providerMatch: 'NordVPN',
    description: 'Быстрые серверы, защита от DDoS и Meshnet для частной LAN.',
    requiresRegistration: true,
    bundledInSetup: false,
    downloadUrl: 'https://downloads.nordcdn.com/apps/windows/NordVPN/latest/NordVPNSetup.exe',
    websiteUrl: 'https://nordvpn.com/download/',
    fileName: 'NordVPNSetup.exe',
    exeCandidates: ['C:\\Program Files\\NordVPN\\NordVPN.exe'],
  },
  {
    id: 'windscribe',
    name: 'Windscribe',
    providerMatch: 'Windscribe',
    description: 'Поддержка WireGuard, split tunneling и бесплатный тариф.',
    requiresRegistration: true,
    bundledInSetup: false,
    downloadUrl: 'https://windscribe.com/install/desktop/windows',
    websiteUrl: 'https://windscribe.com/download/',
    fileName: 'Windscribe.exe',
    exeCandidates: ['C:\\Program Files\\Windscribe\\Windscribe.exe'],
  },
  {
    id: 'expressvpn',
    name: 'ExpressVPN',
    providerMatch: 'ExpressVPN',
    description: 'Широкая сеть серверов, AES-256 и защита от DDoS.',
    requiresRegistration: true,
    bundledInSetup: false,
    downloadUrl: '',
    websiteUrl: 'https://www.expressvpn.com/vpn-software/vpn-windows',
    fileName: 'ExpressVPNSetup.exe',
    exeCandidates: ['C:\\Program Files (x86)\\ExpressVPN\\expressvpn-ui\\ExpressVPN.exe'],
  },
  {
    id: 'protonvpn',
    name: 'Proton VPN',
    providerMatch: 'Proton VPN',
    description: 'Высокая приватность и бесплатный тариф без лимита трафика.',
    requiresRegistration: true,
    bundledInSetup: false,
    downloadUrl: 'https://vpn.protondownload.com/download/ProtonVPN_v3.4.2_x64.exe',
    websiteUrl: 'https://protonvpn.com/download-windows',
    fileName: 'ProtonVPNSetup.exe',
    exeCandidates: ['C:\\Program Files\\Proton\\VPN\\ProtonVPN.Launcher.exe'],
  },
  {
    id: 'hideme',
    name: 'hide.me VPN',
    providerMatch: 'hide.me',
    description: 'Кроссплатформенный VPN с бесплатным планом.',
    requiresRegistration: true,
    bundledInSetup: false,
    downloadUrl: 'https://hide.me/download/win',
    websiteUrl: 'https://hide.me/en/software/windows',
    fileName: 'HideMeSetup.exe',
    exeCandidates: ['C:\\Program Files (x86)\\hide.me VPN\\Hide.me.exe'],
  },
];

export class VpnCatalogService {
  private progress: VpnInstallProgress = {
    id: '',
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    status: 'idle',
  };

  public getProgress(): VpnInstallProgress {
    return this.progress;
  }

  public listProviders(): VpnProviderInfo[] {
    const adapters = detectVpnAdapters();
    return VPN_CATALOG.map((item) => {
      const adapter = adapters.find((a) => a.provider === item.providerMatch);
      const exeInstalled = item.exeCandidates.some((p) => {
        try {
          return fs.existsSync(p);
        } catch {
          return false;
        }
      });

      return {
        id: item.id,
        name: item.name,
        description: item.description,
        requiresRegistration: item.requiresRegistration,
        bundledInSetup: item.bundledInSetup,
        downloadUrl: item.downloadUrl,
        websiteUrl: item.websiteUrl,
        detectedIp: adapter?.ip || null,
        installed: Boolean(adapter) || exeInstalled,
      };
    });
  }

  public async downloadAndLaunchInstaller(id: string): Promise<{
    success: boolean;
    message: string;
    filePath?: string;
    fallbackUrl?: string;
  }> {
    const item = VPN_CATALOG.find((c) => c.id === id);
    if (!item) {
      return { success: false, message: `Неизвестный VPN-провайдер: ${id}` };
    }

    // Check if bundled installer already exists locally
    const bundledCandidates = [
      path.resolve(process.cwd(), 'installers', item.fileName),
      path.resolve(process.cwd(), 'assets', 'installers', item.fileName),
      path.resolve(process.cwd(), '../../assets/installers', item.fileName),
    ];
    for (const localFile of bundledCandidates) {
      if (fs.existsSync(localFile)) {
        const verified = await this.verifyInstallerIntegrity(localFile, item.expectedSha256);
        if (!verified.ok) {
          return {
            success: false,
            message: `Встроенный установщик ${item.name} не прошёл проверку подписи/хеша: ${verified.reason}`,
            fallbackUrl: item.websiteUrl,
          };
        }
        this.launchInstallerFile(localFile);
        return { success: true, message: `Запущен проверенный встроенный установщик ${item.name}`, filePath: localFile };
      }
    }

    if (!item.downloadUrl) {
      return {
        success: false,
        message: `Прямая ссылка на установщик ${item.name} недоступна. Откройте официальный сайт разработчика.`,
        fallbackUrl: item.websiteUrl,
      };
    }

    let downloadDir = '';
    let targetPath = '';

    this.progress = {
      id: item.id,
      percent: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      status: 'downloading',
      message: `Скачивание ${item.name}...`,
    };

    try {
      let currentUrl = item.downloadUrl;
      let res: Response | undefined;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (!validateDownloadUrl(currentUrl) || !(await validateResolvedDownloadUrl(currentUrl))) {
          throw new Error(`Заблокирован небезопасный URL или redirect: ${currentUrl}`);
        }
        const attempt = await fetch(currentUrl, {
          redirect: 'manual',
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(45000),
        });
        if ([301, 302, 303, 307, 308].includes(attempt.status)) {
          const loc = attempt.headers.get('location');
          await attempt.body?.cancel();
          if (!loc) {
            throw new Error(`Отсутствует Location при HTTP ${attempt.status}`);
          }
          if (hop === MAX_REDIRECTS) {
            throw new Error('Превышено максимальное число redirect-ов');
          }
          currentUrl = new URL(loc, currentUrl).href;
          continue;
        }
        res = attempt;
        break;
      }

      const contentType = (res?.headers.get('content-type') || '').toLowerCase();
      if (!res || !res.ok || !res.body || contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
        this.progress = {
          id: item.id,
          percent: 0,
          downloadedBytes: 0,
          totalBytes: 0,
          status: 'error',
          message: 'Требуется загрузка со страницы разработчика',
        };
        return {
          success: false,
          message: `Откройте страницу загрузки ${item.name} в браузере.`,
          fallbackUrl: item.websiteUrl,
        };
      }

      // Скачиваем в уникальную защищённую подпапку (защита от TOCTOU в общем %TEMP%)
      downloadDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'craftsphere-vpn-'));
      targetPath = path.join(downloadDir, path.basename(item.fileName));

      const totalBytes = parseInt(res.headers.get('content-length') || '0', 10);
      let downloadedBytes = 0;
      const self = this;

      const tracker = new Transform({
        transform(chunk, _enc, cb) {
          downloadedBytes += chunk.length;
          const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 50;
          self.progress = {
            id: item.id,
            percent,
            downloadedBytes,
            totalBytes,
            status: 'downloading',
            message: `Скачивание ${item.name}... ${percent}%`,
          };
          cb(null, chunk);
        },
      });

      await pipeline(Readable.fromWeb(res.body as any), tracker, fs.createWriteStream(targetPath, { flags: 'wx' }));

      this.progress = {
        id: item.id,
        percent: 99,
        downloadedBytes,
        totalBytes: downloadedBytes,
        status: 'downloading',
        message: `Проверка цифровой подписи ${item.name}...`,
      };

      const verified = await this.verifyInstallerIntegrity(targetPath, item.expectedSha256);
      if (!verified.ok) {
        await fs.promises.rm(downloadDir, { recursive: true, force: true }).catch(() => {});
        this.progress = {
          id: item.id,
          percent: 0,
          downloadedBytes,
          totalBytes: downloadedBytes,
          status: 'error',
          message: `Проверка безопасности не пройдена: ${verified.reason}`,
        };
        return {
          success: false,
          message: `Установщик ${item.name} отклонён: ${verified.reason}. Скачайте его с официального сайта.`,
          fallbackUrl: item.websiteUrl,
        };
      }

      this.progress = {
        id: item.id,
        percent: 100,
        downloadedBytes,
        totalBytes: downloadedBytes,
        status: 'installing',
        message: `Запуск проверенного установщика ${item.name}...`,
      };

      this.launchInstallerFile(targetPath);

      this.progress = {
        id: item.id,
        percent: 100,
        downloadedBytes,
        totalBytes: downloadedBytes,
        status: 'completed',
        message: `Установщик ${item.name} проверен и запущен`,
      };

      return {
        success: true,
        message: `Установщик ${item.name} проверен (SHA-256/Authenticode) и запущен.`,
        filePath: targetPath,
      };
    } catch (err: any) {
      if (downloadDir) {
        await fs.promises.rm(downloadDir, { recursive: true, force: true }).catch(() => {});
      }
      this.progress = {
        id: item.id,
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        status: 'error',
        message: err?.message || 'Ошибка скачивания',
      };
      return {
        success: false,
        message: err?.message || `Не удалось скачать ${item.name}`,
        fallbackUrl: item.websiteUrl,
      };
    }
  }

  private async verifyInstallerIntegrity(
    filePath: string,
    expectedSha256?: string
  ): Promise<{ ok: boolean; reason?: string }> {
    let shaOk = false;
    if (expectedSha256) {
      const hash = crypto.createHash('sha256');
      await new Promise<void>((resolve, reject) => {
        const s = fs.createReadStream(filePath);
        s.on('data', (chunk) => hash.update(chunk));
        s.on('end', () => resolve());
        s.on('error', reject);
      });
      const actual = hash.digest('hex').toLowerCase();
      if (actual !== expectedSha256.toLowerCase()) {
        return { ok: false, reason: `Несовпадение SHA-256 (получен ${actual.slice(0, 12)}...)` };
      }
      shaOk = true;
    }

    if (process.platform === 'win32') {
      try {
        const escaped = filePath.replace(/'/g, "''");
        const { stdout } = await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `$sig = Get-AuthenticodeSignature -LiteralPath '${escaped}'; Write-Output $sig.Status`,
          ],
          { windowsHide: true, timeout: 15000 }
        );
        const status = (stdout || '').trim();
        if (status === 'Valid') {
          return { ok: true };
        }
        return { ok: false, reason: `Недействительная цифровая подпись Authenticode (${status || 'Unknown'})` };
      } catch (err: any) {
        if (shaOk) return { ok: true };
        return { ok: false, reason: `Не удалось проверить Authenticode подпись: ${err?.message || err}` };
      }
    }

    return shaOk ? { ok: true } : { ok: false, reason: 'Отсутствует SHA-256 или подпись для проверки' };
  }

  private launchInstallerFile(filePath: string): void {
    const isMsi = filePath.toLowerCase().endsWith('.msi');
    const cmd = isMsi ? 'msiexec.exe' : filePath;
    const args = isMsi ? ['/i', filePath] : [];
    const child = spawn(cmd, args, {
      detached: true,
      stdio: 'ignore',
      shell: false,
    });
    child.unref();
  }
}
