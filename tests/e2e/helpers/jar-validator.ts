import fs from 'node:fs';
import crypto from 'node:crypto';

/**
 * Валидатор целостности JAR/ZIP файлов, сигнатур и контрольных сумм.
 */
export class JarValidator {
  /**
   * Проверка ZIP/JAR сигнатуры:
   * Стандартный ZIP начинается с PK\x03\x04 (0x50, 0x4B, 0x03, 0x04)
   * Пустой ZIP архив может начинаться с PK\x05\x06 (0x50, 0x4B, 0x05, 0x06)
   */
  public static validateZipSignature(filePathOrBuffer: string | Buffer): boolean {
    let buf: Buffer;
    if (typeof filePathOrBuffer === 'string') {
      if (!fs.existsSync(filePathOrBuffer)) return false;
      const fd = fs.openSync(filePathOrBuffer, 'r');
      buf = Buffer.alloc(4);
      fs.readSync(fd, buf, 0, 4, 0);
      fs.closeSync(fd);
    } else {
      buf = filePathOrBuffer;
    }

    if (buf.length < 4) return false;

    // 0x50 0x4B 0x03 0x04 (PK\x03\x04)
    const isStandardZip = buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04;
    // 0x50 0x4B 0x05 0x06 (PK\x05\x06) - End of Central Directory (пустой архив)
    const isEmptyZip = buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x05 && buf[3] === 0x06;

    return isStandardZip || isEmptyZip;
  }

  /**
   * Вычисление хеша файла (SHA-1, SHA-256, SHA-512)
   */
  public static getFileHash(filePathOrBuffer: string | Buffer, algorithm: 'sha1' | 'sha256' | 'sha512' = 'sha256'): string {
    const hash = crypto.createHash(algorithm);
    if (typeof filePathOrBuffer === 'string') {
      const data = fs.readFileSync(filePathOrBuffer);
      hash.update(data);
    } else {
      hash.update(filePathOrBuffer);
    }
    return hash.digest('hex');
  }

  /**
   * Проверка минимального размера файла
   */
  public static validateFileSize(filePath: string, minBytes: number = 1024): boolean {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    return stat.size >= minBytes;
  }

  /**
   * Проверка наличия HTML-контента (защита от сохранения HTML-страниц 404/Cloudflare под видом JAR)
   */
  public static isHtmlContent(filePathOrBuffer: string | Buffer): boolean {
    let content: string;
    if (typeof filePathOrBuffer === 'string') {
      if (!fs.existsSync(filePathOrBuffer)) return false;
      const fd = fs.openSync(filePathOrBuffer, 'r');
      const buf = Buffer.alloc(2048);
      const bytesRead = fs.readSync(fd, buf, 0, 2048, 0);
      fs.closeSync(fd);
      content = buf.subarray(0, bytesRead).toString('utf8').toLowerCase();
    } else {
      content = filePathOrBuffer.subarray(0, 2048).toString('utf8').toLowerCase();
    }

    const htmlSignatures = [
      '<!doctype html',
      '<html',
      '<head',
      '<title',
      '<body',
      'cloudflare',
      'error 404',
      'not found'
    ];

    return htmlSignatures.some(sig => content.includes(sig));
  }

  /**
   * Чтение списка файлов внутри ZIP/JAR без внешних зависимостей (парсинг Local File Headers)
   */
  public static readZipFileNames(filePathOrBuffer: string | Buffer): string[] {
    let buf: Buffer;
    if (typeof filePathOrBuffer === 'string') {
      if (!fs.existsSync(filePathOrBuffer)) return [];
      buf = fs.readFileSync(filePathOrBuffer);
    } else {
      buf = filePathOrBuffer;
    }

    const names: string[] = [];
    let offset = 0;

    // Парсим Local File Headers (сигнатура 0x04034b50)
    while (offset + 30 <= buf.length) {
      const sig = buf.readUInt32LE(offset);
      if (sig === 0x04034b50) {
        const compMethod = buf.readUInt16LE(offset + 8);
        const compSize = buf.readUInt32LE(offset + 18);
        const nameLen = buf.readUInt16LE(offset + 26);
        const extraLen = buf.readUInt16LE(offset + 28);
        const nameStart = offset + 30;
        const nameEnd = nameStart + nameLen;

        if (nameEnd <= buf.length) {
          const name = buf.subarray(nameStart, nameEnd).toString('utf8');
          names.push(name);
        }

        offset = nameStart + nameLen + extraLen + compSize;
      } else {
        break;
      }
    }

    return names;
  }
}
