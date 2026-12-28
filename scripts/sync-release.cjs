const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const APP_VERSION = rootPkg.version;

function run() {
  console.log(`[Sync] Пересборка CraftSphere v${APP_VERSION}...`);
  execFileSync(process.execPath, [path.join(root, 'scripts', 'bundle-exe.mjs')], {
    cwd: root,
    stdio: 'inherit',
  });

  if (process.env.SKIP_INSTALLER !== '1') {
    console.log(`[Sync] Сборка CraftSphere-Setup-${APP_VERSION}.exe...`);
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-installer.mjs')], {
      cwd: root,
      stdio: 'inherit',
    });
  }
  console.log(`[Sync] Готово: CraftSphere v${APP_VERSION}`);
}

run();
