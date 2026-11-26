const path = require('path');
const fs = require('fs');

(async () => {
  const { ModrinthService } = require('../packages/backend/dist/modrinth-api.js');
  const serverDir = 'F:\\Projects\\craft-sphere\\release\\CraftSphere-win32-x64\\resources\\app\\backend\\server';
  const srv = new ModrinthService(serverDir);
  console.log('Testing real download for Chunky from Modrinth...');
  const res = await srv.install('chunky', 'plugin');
  console.log('Install result:', res);
  if (res.success && res.fileName) {
    const dest = path.join(serverDir, 'plugins', res.fileName);
    const size = fs.statSync(dest).size;
    console.log(`REAL FILE VERIFIED: ${dest} (${size} bytes)`);
  }
})();
