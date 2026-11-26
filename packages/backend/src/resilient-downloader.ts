import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';

const execFileAsync = promisify(execFile);
import { Readable } from 'node:stream';
import { sanitizeFileName, validateDownloadUrl } from './security-validator.js';

export interface DownloadOptions {
  timeoutMs?: number;
  expectedSha1?: string;
  expectedSha256?: string;
  expectedSha512?: string;
  minSize?: number;
  headers?: Record<string, string>;
  userAgent?: string;
  customName?: string;
}

export interface DownloadResult {
  success: boolean;
  filePath?: string;
  fileName?: string;
  size?: number;
  error?: string;
  hashVerified?: boolean;
}

const DEFAULT_USER_AGENT = 'CraftSphere/1.0.0 (contact@craftsphere.local)';
const DEFAULT_TIMEOUT_MS = 45000;
const DEFAULT_MIN_SIZE = 1024;

/**
 * Вычисляет хеш файла по заданному алгоритму (sha1, sha256, sha512).
 */
export async function calculateFileHash(
  filePath: string,
  algorithm: 'sha1' | 'sha256' | 'sha512'
): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm);
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', (err) => reject(err));
  });
}

/**
 * Проверяет, является ли содержимое файла HTML-страницей (вместо бинарного JAR-файла).
 */
export function isHtmlFile(filePath: string): boolean {
  if (!fs.existsSync(filePath)) return false;
  try {
    const fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(2048);
    const bytesRead = fs.readSync(fd, buffer, 0, 2048, 0);
    fs.closeSync(fd);

    if (bytesRead === 0) return false;
    const text = buffer.toString('utf8', 0, bytesRead).toLowerCase().trim();

    return (
      text.includes('<!doctype html') ||
      text.includes('<html') ||
      (text.includes('<head') && text.includes('<title')) ||
      text.includes('<body')
    );
  } catch {
    return false;
  }
}

/**
 * Извлекает имя файла из заголовка Content-Disposition или URL.
 */
export function extractFileNameFromHeadersOrUrl(
  contentDisposition: string | null | undefined,
  finalUrl: string,
  fallbackName?: string
): string {
  if (contentDisposition) {
    // Поддержка RFC 5987 / 6266: filename*=UTF-8''...
    const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
    if (utf8Match && utf8Match[1]) {
      try {
        const decoded = decodeURIComponent(utf8Match[1]);
        return sanitizeFileName(decoded);
      } catch {}
    }

    // Стандартный filename="..."
    const standardMatch = contentDisposition.match(/filename=["']?([^"';]+)["']?/i);
    if (standardMatch && standardMatch[1]) {
      return sanitizeFileName(standardMatch[1]);
    }
  }

  // Извлечение из URL
  try {
    const parsed = new URL(finalUrl);
    const base = path.basename(parsed.pathname);
    if (base && base.endsWith('.jar')) {
      return sanitizeFileName(base);
    }
  } catch {}

  if (fallbackName) {
    const safe = sanitizeFileName(fallbackName);
    return safe.endsWith('.jar') ? safe : `${safe}.jar`;
  }

  return `download_${Date.now()}.jar`;
}

/**
 * Отказоустойчивый загрузчик файлов с поддержкой curl fallback, валидацией типов и хешей.
 */
export class ResilientDownloader {
  /**
   * Скачивает файл по URL в destPath.
   * Если destPath - директория или имя файла нужно определить автоматически,
   * путь будет уточнен на основе Content-Disposition/URL.
   */
  public static async download(
    url: string,
    destPathOrDir: string,
    options: DownloadOptions = {}
  ): Promise<DownloadResult> {
    if (!validateDownloadUrl(url)) {
      return {
        success: false,
        error: `Загрузка заблокирована политикой безопасности (недопустимый URL): ${url}`,
      };
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const minSize = options.minSize ?? DEFAULT_MIN_SIZE;
    const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;

    // Определяем, является ли путь папкой или файлом
    let isDirectory = false;
    try {
      if (fs.existsSync(destPathOrDir) && fs.statSync(destPathOrDir).isDirectory()) {
        isDirectory = true;
      }
    } catch {}

    if (
      destPathOrDir.endsWith('/') ||
      destPathOrDir.endsWith('\\') ||
      Boolean(options.customName) ||
      !path.extname(destPathOrDir)
    ) {
      isDirectory = true;
    }

    let destDir = isDirectory ? destPathOrDir : path.dirname(destPathOrDir);
    let targetFileName = isDirectory
      ? options.customName
        ? sanitizeFileName(options.customName.endsWith('.jar') ? options.customName : `${options.customName}.jar`)
        : `temp_${Date.now()}.jar`
      : path.basename(destPathOrDir);

    // Гарантируем существование целевой директории
    fs.mkdirSync(destDir, { recursive: true });

    let finalDestPath = path.join(destDir, targetFileName);

    let downloadSucceeded = false;
    let finalUrl = url;
    let finalContentType = '';
    let extractedFileName: string | undefined;

    // 1. Попытка скачивания через нативный fetch
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      const headers: Record<string, string> = {
        'User-Agent': userAgent,
        Accept: 'application/java-archive, application/octet-stream, application/x-jar, */*',
        ...(options.headers || {}),
      };

      const response = await fetch(url, {
        headers,
        signal: controller.signal,
        redirect: 'follow',
      });
      clearTimeout(timeoutId);

      finalUrl = response.url || url;
      if (!validateDownloadUrl(finalUrl)) {
        throw new Error(`Перенаправление на недопустимый или небезопасный URL заблокировано: ${finalUrl}`);
      }
      finalContentType = response.headers.get('content-type') || '';
      const contentDisposition = response.headers.get('content-disposition');

      // Если ответ - HTML страница (например редирект на GitHub релиз или Cloudflare челлендж)
      if (finalContentType.includes('text/html') || finalContentType.includes('application/xhtml+xml')) {
        throw new Error(
          `Сервер вернул HTML-страницу (${finalContentType}) вместо файла. Возможно, требуется прямая ссылка на JAR-релиз.`
        );
      }

      if (!response.ok) {
        throw new Error(`HTTP ошибка ${response.status}: ${response.statusText}`);
      }

      if (response.body) {
        // Уточняем имя файла из заголовков или URL, если имя не было жестко задано
        if (!options.customName) {
          extractedFileName = extractFileNameFromHeadersOrUrl(contentDisposition, finalUrl, targetFileName);
          if (extractedFileName && extractedFileName !== targetFileName) {
            targetFileName = extractedFileName;
            finalDestPath = path.join(destDir, targetFileName);
          }
        }

        const nodeStream = Readable.fromWeb(response.body as any);
        await pipeline(nodeStream, fs.createWriteStream(finalDestPath));
        downloadSucceeded = true;
      }
    } catch (fetchErr: any) {
      console.warn(
        `[ResilientDownloader] fetch завершился ошибкой (${fetchErr?.message || fetchErr}). Запуск резервного curl.exe...`
      );

      // Очищаем частично загруженный файл, если есть
      try {
        if (fs.existsSync(finalDestPath)) fs.unlinkSync(finalDestPath);
      } catch {}

      // 2. Резервный вызов curl.exe для обхода проблем TLS renegotiation (например, cdn.modrinth.com на Windows)
      try {
        const curlTimeoutSeconds = Math.max(10, Math.ceil(timeoutMs / 1000));
        const curlArgs: string[] = [
          '-s',
          '-L',
          '--fail',
          '--proto',
          '=https',
          '--proto-redir',
          '=https',
          '--max-time',
          String(curlTimeoutSeconds),
          '-A',
          userAgent,
        ];

        if (options.headers) {
          for (const [key, value] of Object.entries(options.headers)) {
            curlArgs.push('-H', `${key}: ${value}`);
          }
        }

        // Передаем URL и путь назначения в curl
        curlArgs.push(url, '-o', finalDestPath);

        await execFileAsync('curl.exe', curlArgs, {
          windowsHide: true,
          timeout: timeoutMs + 5000,
        });

        if (fs.existsSync(finalDestPath)) {
          downloadSucceeded = true;
          console.log(`[ResilientDownloader] curl.exe успешно скачал файл: ${finalDestPath}`);
        } else {
          throw new Error('curl.exe завершился без создания файла');
        }
      } catch (curlErr: any) {
        console.error(`[ResilientDownloader] Ошибка резервного curl.exe:`, curlErr?.message || curlErr);
        try {
          if (fs.existsSync(finalDestPath)) fs.unlinkSync(finalDestPath);
        } catch {}

        return {
          success: false,
          error: `Не удалось загрузить файл ни через fetch, ни через curl.exe: ${curlErr?.message || curlErr}`,
        };
      }
    }

    if (!downloadSucceeded || !fs.existsSync(finalDestPath)) {
      return {
        success: false,
        error: 'Файл не был сохранен на диск.',
      };
    }

    // 3. Валидация скачанного файла
    const stats = fs.statSync(finalDestPath);

    // Проверка минимального размера
    if (stats.size < minSize) {
      try {
        fs.unlinkSync(finalDestPath);
      } catch {}
      return {
        success: false,
        size: stats.size,
        error: `Размер скачанного файла (${stats.size} байт) меньше допустимого минимума (${minSize} байт).`,
      };
    }

    // Проверка на HTML-контент (защита от сохранения HTML-страниц под видом .jar)
    if (isHtmlFile(finalDestPath)) {
      try {
        fs.unlinkSync(finalDestPath);
      } catch {}
      return {
        success: false,
        size: stats.size,
        error: 'Скачанный файл является HTML-страницей вместо JAR-файла (редирект на веб-страницу или капчу).',
      };
    }

    // 4. Проверка контрольных сумм хешей (SHA-1, SHA-256, SHA-512)
    let hashVerified = false;

    if (options.expectedSha1) {
      try {
        const actualSha1 = await calculateFileHash(finalDestPath, 'sha1');
        if (actualSha1.toLowerCase() !== options.expectedSha1.toLowerCase()) {
          try {
            fs.unlinkSync(finalDestPath);
          } catch {}
          return {
            success: false,
            size: stats.size,
            error: `Несоответствие SHA-1: ожидалось ${options.expectedSha1}, получено ${actualSha1}`,
          };
        }
        hashVerified = true;
      } catch (hErr: any) {
        console.warn('[ResilientDownloader] Ошибка вычисления SHA-1:', hErr);
      }
    }

    if (options.expectedSha256) {
      try {
        const actualSha256 = await calculateFileHash(finalDestPath, 'sha256');
        if (actualSha256.toLowerCase() !== options.expectedSha256.toLowerCase()) {
          try {
            fs.unlinkSync(finalDestPath);
          } catch {}
          return {
            success: false,
            size: stats.size,
            error: `Несоответствие SHA-256: ожидалось ${options.expectedSha256}, получено ${actualSha256}`,
          };
        }
        hashVerified = true;
      } catch (hErr: any) {
        console.warn('[ResilientDownloader] Ошибка вычисления SHA-256:', hErr);
      }
    }

    if (options.expectedSha512) {
      try {
        const actualSha512 = await calculateFileHash(finalDestPath, 'sha512');
        if (actualSha512.toLowerCase() !== options.expectedSha512.toLowerCase()) {
          try {
            fs.unlinkSync(finalDestPath);
          } catch {}
          return {
            success: false,
            size: stats.size,
            error: `Несоответствие SHA-512: ожидалось ${options.expectedSha512}, получено ${actualSha512}`,
          };
        }
        hashVerified = true;
      } catch (hErr: any) {
        console.warn('[ResilientDownloader] Ошибка вычисления SHA-512:', hErr);
      }
    }

    return {
      success: true,
      filePath: finalDestPath,
      fileName: path.basename(finalDestPath),
      size: stats.size,
      hashVerified,
    };
  }
}

export const downloadFile = ResilientDownloader.download;
