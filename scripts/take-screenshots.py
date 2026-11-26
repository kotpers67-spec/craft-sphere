import os
import time
import threading
from http.server import SimpleHTTPRequestHandler, HTTPServer
from playwright.sync_api import sync_playwright

ROOT_DIR = r"F:\Projects\craft-sphere"
FRONTEND_DIST = os.path.join(ROOT_DIR, "packages", "frontend", "dist")
OUTPUT_DIRS = [
    os.path.join(ROOT_DIR, "screenshots"),
    r"C:\Users\kotpe\.gemini\antigravity\brain\cbbb70ee-c88c-4ae2-ae18-58d3776d9766\screenshots"
]

for d in OUTPUT_DIRS:
    os.makedirs(d, exist_ok=True)

class DistHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=FRONTEND_DIST, **kwargs)

    def log_message(self, format, *args):
        pass

server = HTTPServer(("127.0.0.1", 8990), DistHandler)
server_thread = threading.Thread(target=server.serve_forever, daemon=True)
server_thread.start()
print("✓ Локальный веб-сервер запущен на http://127.0.0.1:8990")

chrome_path = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
if not os.path.exists(chrome_path):
    chrome_path = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"

with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=chrome_path,
        headless=True,
        args=["--disable-gpu", "--no-sandbox"]
    )
    context = browser.new_context(
        viewport={"width": 1440, "height": 900},
        device_scale_factor=1.25,
        color_scheme="dark"
    )
    page = context.new_page()
    page.goto("http://127.0.0.1:8990", wait_until="networkidle")
    page.wait_for_selector("aside", timeout=10000)
    time.sleep(1.2)

    def save_screen(filename):
        buf = page.screenshot(type="png", full_page=False)
        for target_dir in OUTPUT_DIRS:
            dest = os.path.join(target_dir, filename)
            with open(dest, "wb") as f:
                f.write(buf)
        print(f"✓ Сохранен скриншот: {filename}")

    # 1. Тёмная тема (Swiss Midnight)
    page.evaluate("document.documentElement.setAttribute('data-theme', 'dark')")
    time.sleep(0.5)
    save_screen("theme-01-dark-swiss.png")

    # 2. Классическая белая тема (Classic Snow Light)
    page.evaluate("document.documentElement.setAttribute('data-theme', 'light')")
    time.sleep(0.6)
    save_screen("theme-02-classic-white.png")

    # 3. Классика Aternos (Aternos Slate Blue)
    page.evaluate("document.documentElement.setAttribute('data-theme', 'classic')")
    time.sleep(0.6)
    save_screen("theme-03-aternos-slate.png")

    # 4. OLED Black (Pure Deep Black)
    page.evaluate("document.documentElement.setAttribute('data-theme', 'oled')")
    time.sleep(0.6)
    save_screen("theme-04-oled-black.png")

    # 5. Экран настроек с галереей стилей
    buttons = page.locator("aside nav button")
    if buttons.count() > 5:
        # Переходим в Настройки (Tab 5)
        buttons.nth(5).click()
        time.sleep(0.8)
        # Показываем в темном и белом стилях
        save_screen("theme-05-options-oled.png")
        page.evaluate("document.documentElement.setAttribute('data-theme', 'light')")
        time.sleep(0.6)
        save_screen("theme-06-options-white.png")

    browser.close()

server.shutdown()
print("🎉 ВСЕ СКРИНШОТЫ ДИЗАЙНОВ УСПЕШНО СОХРАНЕНЫ!")
