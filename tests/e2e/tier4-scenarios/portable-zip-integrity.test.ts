import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { JarValidator } from '../helpers/jar-validator.js';

describe('Tier 4: Portable ZIP Archive Integrity (CS-E2E-T4-04)', () => {
  const zipPath = path.resolve(process.cwd(), 'release/CraftSphere-Portable-v1.0.0.zip');
  const createZipScriptPath = path.resolve(process.cwd(), 'scripts/create-zip.mjs');

  it('CS-E2E-T4-04: Генерация и 100% верификация целостности архива Portable ZIP (7-Zip тест)', () => {
    // 1. Проверка существования файла архива
    assert.strictEqual(
      fs.existsSync(zipPath),
      true,
      `Портативный архив должен присутствовать по пути: ${zipPath}`
    );

    // 2. Проверка размера архива (> 600 МБ)
    const stat = fs.statSync(zipPath);
    assert.ok(
      stat.size > 600 * 1024 * 1024,
      `Размер архива (${stat.size} байт) должен превышать 600 МБ`
    );

    // 3. Проверка ZIP magic bytes (PK\x03\x04)
    assert.strictEqual(
      JarValidator.validateZipSignature(zipPath),
      true,
      'Архив должен иметь валидные сигнатурные байты PK\\x03\\x04'
    );

    // 4. Проверка скрипта сборщика архива
    assert.strictEqual(
      fs.existsSync(createZipScriptPath),
      true,
      'Скрипт scripts/create-zip.mjs должен существовать в проекте'
    );

    // 5. Тестирование целостности через 7-Zip (если 7z доступен в системе)
    const sevenZipPaths = [
      'C:\\Program Files\\7-Zip\\7z.exe',
      '7z',
      '7z.exe',
    ];

    let sevenZipExe: string | null = null;
    for (const p of sevenZipPaths) {
      try {
        const check = spawnSync(p, ['--help'], { windowsHide: true });
        if (check.status === 0 || check.stdout?.length > 0) {
          sevenZipExe = p;
          break;
        }
      } catch {}
    }

    if (sevenZipExe) {
      // Запуск 7-Zip теста целостности (проверка всех контрольных сумм CRC внутри архива)
      const testRun = spawnSync(sevenZipExe, ['t', zipPath], {
        windowsHide: true,
        encoding: 'utf8',
        timeout: 60000,
      });

      assert.strictEqual(testRun.status, 0, `7-Zip проверка должна завершиться с кодом 0: ${testRun.stderr}`);
      assert.ok(
        testRun.stdout.includes('Everything is Ok') || testRun.stdout.includes('Ok'),
        'Вывод 7-Zip должен содержать "Everything is Ok"'
      );
    }
  });
});
