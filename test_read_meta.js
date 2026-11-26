const fs = require('fs');
const path = require('path');

const serverDir = 'F:\\Projects\\craft-sphere-rust\\server';
const metaPath = path.join(serverDir, 'craftsphere-server.json');
console.log('metaPath exists:', fs.existsSync(metaPath));
if (fs.existsSync(metaPath)) {
  console.log('Content:', fs.readFileSync(metaPath, 'utf8'));
}
