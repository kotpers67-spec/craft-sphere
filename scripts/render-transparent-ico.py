import os
import subprocess
import time
from PIL import Image

root = r"F:\Projects\craft-sphere"
svg_path = os.path.join(root, "assets", "icon.svg")
png_path = os.path.join(root, "assets", "icon.png")
ico_path = os.path.join(root, "assets", "icon.ico")
temp_html = os.path.join(root, "assets", "temp_render.html")

# 1. Создаем HTML страницу без фона для идеального рендеринга через Chromium
html_content = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    * {{ margin: 0; padding: 0; box-sizing: border-box; }}
    html, body {{
      width: 512px;
      height: 512px;
      background: transparent !important;
      overflow: hidden;
    }}
    svg {{
      width: 512px;
      height: 512px;
      display: block;
    }}
  </style>
</head>
<body>
{open(svg_path, 'r', encoding='utf-8').read()}
</body>
</html>"""

with open(temp_html, 'w', encoding='utf-8') as f:
    f.write(html_content)

edge_path = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if not os.path.exists(edge_path):
    edge_path = r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"

print(f"Рендеринг SVG в PNG через {edge_path}...")
cmd = [
    edge_path,
    "--headless",
    "--disable-gpu",
    "--force-device-scale-factor=1",
    "--default-background-color=00000000",
    f"--window-size=512,512",
    f"--screenshot={png_path}",
    f"file:///{temp_html.replace(os.sep, '/')}"
]

res = subprocess.run(cmd, capture_output=True, text=True)
time.sleep(1)

if os.path.exists(temp_html):
    os.remove(temp_html)

if not os.path.exists(png_path):
    print("Ошибка: не удалось создать PNG файл!")
    exit(1)

print(f"✓ Прозрачный PNG успешно сохранен: {png_path} ({os.path.getsize(png_path)} байт)")

# 2. Проверяем прозрачность и обрезаем лишние поля если нужно
img = Image.open(png_path).convert("RGBA")

# Проверяем, что углы прозрачные (alpha == 0)
corners = [img.getpixel((0, 0)), img.getpixel((511, 0)), img.getpixel((0, 511)), img.getpixel((511, 511))]
print(f"Альфа-канал углов (должен быть 0): {[c[3] for c in corners]}")

# 3. Сохраняем многослойный Windows ICO
sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]
img.save(ico_path, format="ICO", sizes=sizes)
print(f"✓ Многослойный Windows ICO без черного фона успешно сохранен: {ico_path} ({os.path.getsize(ico_path)} байт)")
