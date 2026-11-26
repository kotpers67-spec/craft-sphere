const fs = require('fs');
const https = require('https');
const path = require('path');

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        return download(response.headers.location, dest).then(resolve).catch(reject);
      }
      if (response.statusCode !== 200) {
        return reject(new Error(`Status ${response.statusCode}`));
      }
      response.pipe(file);
      file.on('finish', () => {
        file.close();
        resolve(fs.statSync(dest).size);
      });
    }).on('error', (err) => {
      fs.unlink(dest, () => {});
      reject(err);
    });
  });
}

(async () => {
  const pluginsDir = 'F:\\Projects\\craft-sphere\\release\\CraftSphere-win32-x64\\resources\\app\\backend\\server\\plugins';
  try {
    console.log('Downloading Geyser-Spigot...');
    const s1 = await download('https://download.geysermc.org/v2/projects/geyser/versions/latest/builds/latest/downloads/spigot', path.join(pluginsDir, 'Geyser-Spigot.jar'));
    console.log('Geyser size:', s1);
  } catch (e) {
    console.log('Geyser download error:', e.message);
  }
  try {
    console.log('Downloading Floodgate-Spigot...');
    const s2 = await download('https://download.geysermc.org/v2/projects/floodgate/versions/latest/builds/latest/downloads/spigot', path.join(pluginsDir, 'Floodgate-Spigot.jar'));
    console.log('Floodgate size:', s2);
  } catch (e) {
    console.log('Floodgate download error:', e.message);
  }
})();
