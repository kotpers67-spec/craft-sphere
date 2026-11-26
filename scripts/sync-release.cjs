const fs = require('fs');
const path = require('path');
const { execSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const distApp = path.join(root, 'dist-app');

function copy(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
  console.log(`Copied ${src} -> ${dest}`);
}

const targets = [distApp];
const rel1 = path.join(root, 'release', 'CraftSphere-win32-x64', 'resources', 'app');
const rel2 = 'F:\\Projects\\craft-sphere\\release\\CraftSphere-win32-x64\\resources\\app';

if (fs.existsSync(path.dirname(rel1))) targets.push(rel1);
if (fs.existsSync(path.dirname(rel2))) targets.push(rel2);

for (const target of targets) {
  copy(path.join(root, 'packages', 'backend', 'dist'), path.join(target, 'backend', 'dist'));
  fs.copyFileSync(path.join(root, 'packages', 'backend', 'package.json'), path.join(target, 'backend', 'package.json'));
  copy(path.join(root, 'packages', 'frontend', 'dist'), path.join(target, 'frontend', 'dist'));
  copy(path.join(root, 'packages', 'electron', 'dist'), path.join(target, 'electron', 'dist'));
  copy(path.join(root, 'assets'), path.join(target, 'assets'));
}

console.log('SUCCESS: All release and dist-app assets synced.');

if (process.env.SKIP_INSTALLER !== '1') {
  console.log('Building CraftSphere-Setup-1.4.0.exe...');
  execSync('node scripts/build-installer.mjs', { cwd: root, stdio: 'inherit' });
}
