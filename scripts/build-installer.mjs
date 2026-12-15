import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const installerDir = path.join(root, 'packages', 'installer');
const uiDir = path.join(installerDir, 'ui');
const uiPath = path.join(uiDir, 'index.html');
const templateSource = process.env.CRAFTSPHERE_INSTALLER_TEMPLATE
  ? path.resolve(process.env.CRAFTSPHERE_INSTALLER_TEMPLATE)
  : uiPath;

function prepareUiHtml() {
  if (templateSource === uiPath || !fs.existsSync(templateSource)) {
    if (fs.existsSync(uiPath)) return;
    throw new Error(`Не найден макет установщика: ${uiPath}`);
  }
  let html = fs.readFileSync(templateSource, 'utf8');

  html = html.replace(/<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>\s*/g, '');
  html = html.replace(
    /html,\s*body\s*\{[\s\S]*?\}/,
    `html, body {
      width: 100vw;
      height: 100vh;
      margin: 0;
      padding: 0;
      background: var(--win-bg);
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      color: var(--text-primary);
      overflow: hidden;
      user-select: none;
      -webkit-user-select: none;
      -webkit-font-smoothing: antialiased;
    }
    input, textarea {
      user-select: text;
      -webkit-user-select: text;
    }`
  );
  html = html.replace(
    /\n\s*body\s*\{[\s\S]*?\}/,
    `\n    body {
      width: 100vw;
      height: 100vh;
      margin: 0;
      padding: 0;
      background: var(--win-bg);
      overflow: hidden;
    }`
  );
  html = html.replace(
    /\.installer-window\s*\{[\s\S]*?\}/,
    `.installer-window {
      width: 100vw;
      height: 100vh;
      box-sizing: border-box;
      background: var(--win-bg);
      border: 1px solid var(--border-medium);
      border-radius: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      position: relative;
    }
    .screen { padding: 20px 26px 18px; gap: 12px; }
    .overview-hero { padding: 15px 18px; }
    .bento-card { padding: 13px 15px; gap: 8px; }
    .bento-text { font-size: 11.5px; line-height: 1.38; }
    .stepper-row { cursor: default !important; }`
  );
  html = html.replace(
    /<!-- Панель предпросмотра[\s\S]*?<\/div>\s*<!-- Главное окно установщика -->/,
    '<!-- Главное окно установщика -->'
  );
  // Запрещаем ручное переключение шагов кликом по левому сайдбару
  html = html.replace(/<div class="stepper-row([^"]*)" id="nav-(\d+)" onclick="goStep\(\d+\)">/g, '<div class="stepper-row$1" id="nav-$2">');
  html = html.replace(
    /<button class="win-btn" title="Свернуть" aria-label="Свернуть">/,
    `<button class="win-btn" title="Свернуть" aria-label="Свернуть" onclick="sendIpc({cmd:'minimize'})">`
  );
  html = html.replace(
    /onclick="goStep\(1\)"(\s*>\s*<svg width="11" height="11" viewBox="0 0 12 12")/,
    `onclick="sendIpc({cmd:'close'})"$1`
  );
  html = html.replace(/onclick="goStep\(1\)"(\s*>\s*Отмена)/, `onclick="sendIpc({cmd:'close'})"$1`);
  html = html.replace(/onclick="cyclePath\(\)"/, `onclick="sendIpc({cmd:'browse_dir'})"`);
  html = html.replace(/value="C:\\Program Files\\CraftSphere"/, 'value="__DEFAULT_INSTALL_DIR__"');

  const ipcScript = `
    renderBrandLogos = function() {
      document.querySelectorAll("[data-brand-logo]").forEach((slot) => {
        const pad = slot.dataset.brandLogo === "sm" ? "2px" : "5px";
        slot.innerHTML = '<img src="__CRAFTSPHERE_LOGO_URI__" alt="CraftSphere" style="width:100%;height:100%;object-fit:contain;padding:' + pad + ';" />';
      });
    };
    renderBrandLogos();

    function sendIpc(payload) {
      if (window.ipc && typeof window.ipc.postMessage === "function") {
        window.ipc.postMessage(JSON.stringify(payload));
      }
    }

    document.querySelector(".topbar").addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.target.closest(".win-controls")) return;
      sendIpc({ cmd: "drag" });
    });

    window.__onInstallerPathPicked = function(newPath) {
      if (!newPath) return;
      document.getElementById("install-path").value = newPath;
      document.querySelectorAll(".preset-pill").forEach((p) => p.classList.remove("active"));
      syncSummary();
    };

    window.__onInstallerProgress = function(payload) {
      if (!payload || currentStep !== 3) return;
      const p = Math.max(0.01, Math.min(1, Number(payload.progress) || 0));
      updatePipelineVisuals(p);
      if (payload.file) {
        document.getElementById("current-file-path").textContent = "Распаковка: " + payload.file;
      }
      if (payload.speed) {
        document.getElementById("install-speed").textContent = payload.speed;
      }
    };

    window.__onInstallerDone = function(ok, errMsg) {
      if (ok) {
        updatePipelineVisuals(1);
        setTimeout(() => goStep(4), 550);
      } else {
        document.getElementById("current-file-path").textContent = "Ошибка: " + (errMsg || "сбой распаковки");
        document.getElementById("btn-next").disabled = false;
        document.getElementById("btn-next").textContent = "Повторить";
        document.getElementById("btn-next").onclick = () => startRealInstall();
      }
    };

    function startRealInstall() {
      stopInstallSim();
      buildActiveStages();
      renderPipelineDOM();
      updatePipelineVisuals(0.01);
      sendIpc({
        cmd: "start_install",
        install_dir: document.getElementById("install-path").value.trim() || "__DEFAULT_INSTALL_DIR__",
        desktop_shortcut: document.getElementById("opt-desktop").checked,
        start_menu: document.getElementById("opt-startmenu").checked,
        install_radmin: document.getElementById("opt-radmin").checked
      });
    }

    startInstallSim = startRealInstall;
    handleNext = function() {
      if (currentStep === 1) goStep(2);
      else if (currentStep === 2) goStep(3);
      else if (currentStep === 4) {
        const dir = document.getElementById("install-path").value.trim() || "__DEFAULT_INSTALL_DIR__";
        if (document.getElementById("opt-launch").checked) {
          sendIpc({ cmd: "launch_app", install_dir: dir });
        } else {
          sendIpc({ cmd: "close" });
        }
      }
    };
  `;

  html = html.replace(/<\/script>\s*<\/body>/, ipcScript + '\n  </script>\n</body>');
  fs.mkdirSync(uiDir, { recursive: true });
  fs.writeFileSync(uiPath, html, 'utf8');
  console.log('[Installer] UI prepared:', uiPath);
}

function main() {
  prepareUiHtml();

  console.log('[Installer] Building Rust SFX binary (embedded WebView2Loader.dll)...');
  execSync('cargo build --release', { cwd: installerDir, stdio: 'inherit' });

  const stubExe = path.join(installerDir, 'target', 'release', 'craftsphere-installer.exe');
  if (!fs.existsSync(stubExe)) {
    throw new Error(`Не найден собранный бинарник: ${stubExe}`);
  }

  // Вшиваем иконку напрямую в PE-ресурсы stub.exe через rcedit-x64.exe (до добавления SFX-хвоста)
  const iconIco = path.join(root, 'assets', 'icon.ico');
  const rceditCandidates = [
    path.join(root, 'scripts', 'bin', 'rcedit-x64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'hermes', 'hermes-agent', 'apps', 'desktop', 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign', '165995127', 'rcedit-x64.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign', '231205591', 'rcedit-x64.exe'),
    'I:\\Development\\Santiya\\node_modules\\electron-winstaller\\vendor\\rcedit.exe',
  ];
  const rceditPath = rceditCandidates.find((p) => fs.existsSync(p));
  if (!rceditPath) {
    console.warn('[Installer] WARNING: rcedit-x64.exe не найден, иконка CraftSphere.exe не будет обновлена!');
  }
  if (rceditPath && fs.existsSync(iconIco)) {
    console.log('[Installer] Embedding icon via rcedit-x64...');
    execSync(`"${rceditPath}" "${stubExe}" --set-icon "${iconIco}"`, { stdio: 'inherit' });
  }

  const releaseSrc = path.join(root, 'release', 'CraftSphere-win32-x64');
  if (!fs.existsSync(releaseSrc)) {
    throw new Error(`Не найдена папка релиза: ${releaseSrc}`);
  }

  // Копируем playit.exe и RadminVPN.exe внутрь staging/release если нужно
  const playitSrc = path.join(root, 'assets', 'bin', 'playit.exe');
  if (fs.existsSync(playitSrc)) {
    const pDest1 = path.join(releaseSrc, 'assets', 'bin', 'playit.exe');
    fs.mkdirSync(path.dirname(pDest1), { recursive: true });
    fs.copyFileSync(playitSrc, pDest1);
  }
  const radminSrc = path.join(root, 'assets', 'installers', 'RadminVPN.exe');
  if (fs.existsSync(radminSrc)) {
    const rDest = path.join(releaseSrc, 'installers', 'RadminVPN.exe');
    fs.mkdirSync(path.dirname(rDest), { recursive: true });
    fs.copyFileSync(radminSrc, rDest);
  }

  // Вшиваем иконку в сам CraftSphere.exe внутри релиза, чтобы после установки была иконка CraftSphere
  const appExe = path.join(releaseSrc, 'CraftSphere.exe');
  if (rceditPath && fs.existsSync(iconIco) && fs.existsSync(appExe)) {
    console.log('[Installer] Embedding icon into CraftSphere.exe...');
    execSync(`"${rceditPath}" "${appExe}" --set-icon "${iconIco}"`, { stdio: 'inherit' });
  }

  const payloadZip = path.join(root, 'release', 'craftsphere-payload.zip');
  if (fs.existsSync(payloadZip)) fs.unlinkSync(payloadZip);

  console.log('[Installer] Packing SFX payload ZIP...');
  const psCmd = `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${releaseSrc.replace(/'/g, "''")}', '${payloadZip.replace(/'/g, "''")}', [System.IO.Compression.CompressionLevel]::Fastest, $false)`;
  execSync(`powershell -NoProfile -Command "${psCmd}"`, { stdio: 'inherit' });

  const outSetup = path.join(root, 'release', 'CraftSphere-Setup-1.4.0.exe');
  const stubBuf = fs.readFileSync(stubExe);
  const zipBuf = fs.readFileSync(payloadZip);
  const lenBuf = Buffer.alloc(8);
  lenBuf.writeBigUInt64LE(BigInt(zipBuf.length), 0);
  const magicBuf = Buffer.from('CSFX1400', 'ascii');

  const fd = fs.openSync(outSetup, 'w');
  fs.writeSync(fd, stubBuf);
  fs.writeSync(fd, zipBuf);
  fs.writeSync(fd, lenBuf);
  fs.writeSync(fd, magicBuf);
  fs.closeSync(fd);

  fs.unlinkSync(payloadZip);
  const sizeMb = (fs.statSync(outSetup).size / (1024 * 1024)).toFixed(1);
  console.log(`[Installer] Built ${outSetup} (${sizeMb} MB)`);
}

main();
