import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

describe('Tier 4: Inno Setup Installer Integrity (CS-E2E-T4-03)', () => {
  const installerPath = path.resolve(process.cwd(), 'release/CraftSphere-Setup-1.0.0.exe');
  const issScriptPath = path.resolve(process.cwd(), 'scripts/craftsphere-setup.iss');

  it('CS-E2E-T4-03: Проверка сборки и целостности инсталлятора Inno Setup (PE32+ заголовок, MZ сигнатура, размер)', () => {
    // 1. Проверка существования исполняемого файла инсталлятора
    assert.strictEqual(
      fs.existsSync(installerPath),
      true,
      `Инсталлятор должен существовать по пути: ${installerPath}`
    );

    // 2. Проверка размера файла (инсталлятор включает полную сборку Electron, Node, Chromium ~600 МБ)
    const stat = fs.statSync(installerPath);
    assert.ok(
      stat.size > 500 * 1024 * 1024 && stat.size < 750 * 1024 * 1024,
      `Размер инсталлятора (${stat.size} байт) должен находиться в диапазоне 500-750 МБ`
    );

    // 3. Проверка DOS/PE сигнатуры (первые 2 байта: 'MZ' - 0x4D, 0x5A)
    const fd = fs.openSync(installerPath, 'r');
    const headerBuf = Buffer.alloc(1024);
    fs.readSync(fd, headerBuf, 0, 1024, 0);
    fs.closeSync(fd);

    assert.strictEqual(headerBuf[0], 0x4d, 'Байт 0 заголовка должен быть 0x4D (M)');
    assert.strictEqual(headerBuf[1], 0x5a, 'Байт 1 заголовка должен быть 0x5A (Z)');

    // 4. Проверка PE заголовка (смещение по адресу 0x3C указывает на 'PE\0\0')
    const peOffset = headerBuf.readUInt32LE(0x3c);
    assert.ok(peOffset > 0 && peOffset < 1000, 'Смещение PE заголовка должно быть валидным');
    const peSignature = headerBuf.subarray(peOffset, peOffset + 4).toString('binary');
    assert.strictEqual(peSignature, 'PE\0\0', 'Сигнатура PE заголовка должна быть PE\\0\\0');

    // 5. Проверка скрипта Inno Setup (.iss)
    assert.strictEqual(fs.existsSync(issScriptPath), true, 'Скрипт craftsphere-setup.iss должен существовать');
    const issContent = fs.readFileSync(issScriptPath, 'utf8');
    assert.ok(issContent.includes('MyAppName "CraftSphere"'), 'В .iss скрипте должно быть указано имя приложения');
    assert.ok(issContent.includes('OutputDir='), 'В .iss скрипте должна быть указана выходная директория');
    assert.ok(
      issContent.includes('CraftSphere-Setup') || issContent.includes('OutputBaseFilename'),
      'В .iss скрипте должно быть имя инсталлятора'
    );
  });
});
