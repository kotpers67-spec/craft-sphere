import sys
from PIL import Image

src_path = r"C:\Users\kotpe\.gemini\antigravity\brain\cbbb70ee-c88c-4ae2-ae18-58d3776d9766\craftsphere_icon_1794804923411.jpg"
ico_path = r"F:\Projects\craft-sphere\assets\icon.ico"
png_path = r"F:\Projects\craft-sphere\assets\icon.png"

img = Image.open(src_path).convert("RGBA")

# Ensure square
width, height = img.size
min_dim = min(width, height)
left = (width - min_dim) // 2
top = (height - min_dim) // 2
right = left + min_dim
bottom = top + min_dim
img_cropped = img.crop((left, top, right, bottom))

# Save PNG 512x512
img_512 = img_cropped.resize((512, 512), Image.Resampling.LANCZOS)
img_512.save(png_path, "PNG")
print(f"Saved PNG to {png_path}")

# Save Multi-resolution ICO
sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]
img_cropped.save(ico_path, format="ICO", sizes=sizes)
print(f"Saved multi-resolution ICO to {ico_path}")
