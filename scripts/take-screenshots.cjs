const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const outputDirs = [
  path.join(__dirname, '..', 'screenshots'),
  'C:\\Users\\kotpe\\.gemini\\antigravity\\brain\\cbbb70ee-c88c-4ae2-ae18-58d3776d9766\\screenshots',
  'C:\\Users\\kotpe\\.gemini\\antigravity\\brain\\91f1f0ea-160e-4ff6-b780-b8261bb37255\\screenshots',
];

outputDirs.forEach((dir) => {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
});

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    frame: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });

  const indexPath = path.join(__dirname, '..', 'packages', 'frontend', 'dist', 'index.html');
  await win.loadFile(indexPath);

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await sleep(2000); // Ожидание полной инициализации React и анимаций

  const capture = async (name) => {
    const img = await win.webContents.capturePage();
    const png = img.toPNG();
    for (const dir of outputDirs) {
      fs.writeFileSync(path.join(dir, name), png);
    }
    console.log(`[Captured] ${name}`);
  };

  const clickTab = async (index) => {
    await win.webContents.executeJavaScript(`
      (() => {
        const navButtons = document.querySelectorAll('aside nav button');
        if (navButtons[${index}]) {
          navButtons[${index}].click();
        }
      })()
    `);
    await sleep(700);
  };

  // 1. Overview
  await capture('01-overview.png');

  // 2. Console
  await clickTab(1);
  await capture('02-console.png');

  // 3. Friends & Tunnels
  await clickTab(2);
  await capture('03-friends-tunnels.png');

  // 4. Mods & Plugins Catalog
  await clickTab(3);
  await capture('04-mods-plugins-catalog.png');

  // 5. Open Mod Details Modal
  await win.webContents.executeJavaScript(`
    (() => {
      const modCards = document.querySelectorAll('.grid > div');
      if (modCards.length > 0) {
        modCards[0].click();
      }
    })()
  `);
  await sleep(800);
  await capture('05-mod-details-modal.png');

  // Close modal
  await win.webContents.executeJavaScript(`
    (() => {
      const closeBtn = document.querySelector('.fixed button');
      if (closeBtn) closeBtn.click();
    })()
  `);
  await sleep(500);

  // 6. Software & Cores
  await clickTab(4);
  await capture('06-software-cores.png');

  // 7. Options & Auto-start
  await clickTab(5);
  await capture('07-options-properties.png');

  // 8. Players
  await clickTab(6);
  await capture('08-players-management.png');

  // 9. Files
  await clickTab(7);
  await capture('09-file-manager.png');

  // 10. Worlds & Backups
  await clickTab(8);
  await capture('10-worlds-backups.png');

  // Return to Overview for server dropdown & theme showcase
  await clickTab(0);
  await sleep(600);

  // 11. Server Selector Dropdown (Portal z-[9999] verification)
  await win.webContents.executeJavaScript(`
    (() => {
      const serverBtn = document.querySelector('header button');
      if (serverBtn) serverBtn.click();
    })()
  `);
  await sleep(700);
  await capture('11-server-selector-dropdown.png');

  // Close server dropdown by pressing Escape
  await win.webContents.executeJavaScript(`
    (() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    })()
  `);
  await sleep(500);

  // 1. Dark Swiss
  await win.webContents.executeJavaScript("document.documentElement.setAttribute('data-theme', 'dark')");
  await sleep(500);
  await capture('theme-01-dark-swiss.png');

  // 2. Classic White
  await win.webContents.executeJavaScript("document.documentElement.setAttribute('data-theme', 'light')");
  await sleep(500);
  await capture('theme-02-classic-white.png');

  // 3. Aternos Slate
  await win.webContents.executeJavaScript("document.documentElement.setAttribute('data-theme', 'classic')");
  await sleep(500);
  await capture('theme-03-aternos-slate.png');

  // 4. OLED Black
  await win.webContents.executeJavaScript("document.documentElement.setAttribute('data-theme', 'oled')");
  await sleep(500);
  await capture('theme-04-oled-black.png');

  // 5. Options with OLED & White
  await clickTab(5);
  await sleep(600);
  await capture('theme-05-options-oled.png');

  await win.webContents.executeJavaScript("document.documentElement.setAttribute('data-theme', 'light')");
  await sleep(500);
  await capture('theme-06-options-white.png');

  // Reset to default dark theme
  await win.webContents.executeJavaScript("document.documentElement.setAttribute('data-theme', 'dark')");
  await sleep(300);

  console.log('✓ All 10 views + 6 theme showcase screenshots captured successfully!');
  app.quit();
});
