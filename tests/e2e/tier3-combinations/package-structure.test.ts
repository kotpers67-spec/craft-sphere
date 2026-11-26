import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

describe('Tier 3: Package Structure Verification (CS-E2E-T3-04)', () => {
  const packageDir = path.resolve(process.cwd(), 'release/CraftSphere-win32-x64');

  it('CS-E2E-T3-04: Верификация структуры собранного пакета приложения в release/CraftSphere-win32-x64', () => {
    // 1. Проверка директории пакета
    assert.strictEqual(
      fs.existsSync(packageDir),
      true,
      `Директория собранного приложения должна существовать: ${packageDir}`
    );

    // 2. Проверка основного исполняемого файла CraftSphere.exe
    const exePath = path.join(packageDir, 'CraftSphere.exe');
    assert.strictEqual(fs.existsSync(exePath), true, 'CraftSphere.exe должен существовать в корне пакета');
    const exeStat = fs.statSync(exePath);
    assert.ok(exeStat.size > 100 * 1024 * 1024, `Размер CraftSphere.exe (${exeStat.size}) должен быть > 100 МБ`);

    // 3. Проверка runtime библиотек Electron / Chromium
    const requiredLibs = ['ffmpeg.dll', 'icudtl.dat', 'vulkan-1.dll', 'resources.pak'];
    for (const lib of requiredLibs) {
      assert.strictEqual(
        fs.existsSync(path.join(packageDir, lib)),
        true,
        `Библиотека ${lib} должна присутствовать в дистрибутиве`
      );
    }

    // 4. Проверка resources/app
    const appDir = path.join(packageDir, 'resources/app');
    assert.strictEqual(fs.existsSync(appDir), true, 'resources/app должен существовать');

    const appPkgPath = path.join(appDir, 'package.json');
    assert.strictEqual(fs.existsSync(appPkgPath), true, 'resources/app/package.json должен существовать');

    const appPkg = JSON.parse(fs.readFileSync(appPkgPath, 'utf8'));
    assert.ok(appPkg.main, 'В package.json должно быть указано поле main');

    // 5. Проверка наличия собранного фронтенда
    const frontendDist = path.join(appDir, 'frontend/dist');
    assert.strictEqual(
      fs.existsSync(path.join(frontendDist, 'index.html')),
      true,
      'frontend/dist/index.html должен присутствовать в пакете'
    );

    // 6. Проверка наличия модулей бэкенда
    const backendDist = path.join(appDir, 'backend/dist');
    assert.strictEqual(
      fs.existsSync(path.join(backendDist, 'index.js')),
      true,
      'backend/dist/index.js должен присутствовать в пакете'
    );

    // 7. Проверка наличия Fastify в node_modules
    const fastifyModule = path.join(appDir, 'node_modules/fastify');
    assert.strictEqual(
      fs.existsSync(fastifyModule),
      true,
      'Fastify должен быть включен в node_modules пакета приложения'
    );
  });
});
