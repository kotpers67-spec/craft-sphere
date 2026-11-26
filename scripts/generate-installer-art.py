import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = r"F:\Projects\craft-sphere-rust"
ASSETS = os.path.join(ROOT, "assets")
ICON_PATH = os.path.join(ASSETS, "icon.png")


def load_font(size: int, bold: bool = False, mono: bool = False):
    if mono:
        candidates = [
            r"C:\Windows\Fonts\consolab.ttf" if bold else r"C:\Windows\Fonts\consola.ttf",
            r"C:\Windows\Fonts\lucon.ttf",
        ]
    else:
        candidates = [
            r"C:\Windows\Fonts\seguisb.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
        ]
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def build_hero_banner():
    # Hero-баннер в стиле craftsphere-installer-v2.html (584x176)
    w, h = 584, 176
    bg = Image.new("RGB", (w, h), (22, 21, 19))  # #161513

    # Тёплое свечение ember (#e57231) справа сверху
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    gdraw.ellipse((340, -60, 620, 180), fill=(229, 114, 49, 46))
    gdraw.ellipse((-40, 60, 180, 220), fill=(229, 114, 49, 22))
    glow = glow.filter(ImageFilter.GaussianBlur(36))

    composite = Image.alpha_composite(bg.convert("RGBA"), glow)
    draw = ImageDraw.Draw(composite)

    # Тонкая чертёжная сетка справа
    for gx in range(380, w, 18):
        draw.line([(gx, 0), (gx, h)], fill=(255, 247, 235, 9), width=1)
    for gy in range(0, h, 18):
        draw.line([(380, gy), (w, gy)], fill=(255, 247, 235, 9), width=1)

    # Рамка карточки
    draw.rounded_rectangle((0, 0, w - 1, h - 1), radius=12, outline=(52, 49, 44, 255), width=1)

    # Плинт под логотип слева (64x64)
    plinth_x, plinth_y, plinth_s = 22, 30, 68
    draw.rounded_rectangle(
        (plinth_x, plinth_y, plinth_x + plinth_s, plinth_y + plinth_s),
        radius=14,
        fill=(28, 27, 24, 255),
        outline=(229, 114, 49, 110),
        width=1,
    )
    if os.path.exists(ICON_PATH):
        icon = Image.open(ICON_PATH).convert("RGBA").resize((52, 52), Image.Resampling.LANCZOS)
        composite.paste(icon, (plinth_x + 8, plinth_y + 8), icon)

    draw = ImageDraw.Draw(composite)
    font_kicker = load_font(10, bold=True, mono=True)
    font_title = load_font(23, bold=True)
    font_sub = load_font(12, bold=False)
    font_tel = load_font(10, bold=True, mono=True)

    tx = 108
    # Kicker
    draw.ellipse((tx, 28, tx + 6, 34), fill=(229, 114, 49, 255))
    draw.text((tx + 12, 25), "STABLE RELEASE  •  1.4.0", font=font_kicker, fill=(243, 166, 120))

    # Title + Subtitle
    draw.text((tx, 46), "CraftSphere Studio", font=font_title, fill=(244, 239, 232))
    draw.text(
        (tx, 80),
        "Локальная студия для запуска, настройки",
        font=font_sub,
        fill=(168, 160, 149),
    )
    draw.text(
        (tx, 98),
        "и публикации серверов Minecraft без рутины.",
        font=font_sub,
        fill=(168, 160, 149),
    )

    # Нижние теги-чипы
    chips = [
        ("CORE: Rust + Fastify", (38, 28, 22), (229, 114, 49), (246, 176, 132)),
        ("NET: Playit • LAN", (24, 34, 28), (76, 175, 117), (156, 219, 180)),
        ("JAVA: 8 / 17 / 21", (32, 30, 27), (70, 66, 60), (200, 192, 182)),
    ]
    cx = tx
    cy = 128
    for label, fill_c, border_c, text_c in chips:
        bb = draw.textbbox((0, 0), label, font=font_tel)
        cw = bb[2] - bb[0] + 18
        draw.rounded_rectangle((cx, cy, cx + cw, cy + 24), radius=6, fill=fill_c, outline=border_c, width=1)
        draw.text((cx + 9, cy + 5), label, font=font_tel, fill=text_c)
        cx += cw + 8

    out_path = os.path.join(ASSETS, "wizard-hero.bmp")
    composite.convert("RGB").save(out_path, "BMP")
    print("Saved:", out_path)


def build_topbar_icon():
    w, h = 24, 24
    bg = Image.new("RGB", (w, h), (13, 13, 12))  # #0d0d0c
    if os.path.exists(ICON_PATH):
        icon = Image.open(ICON_PATH).convert("RGBA").resize((22, 22), Image.Resampling.LANCZOS)
        bg_rgba = bg.convert("RGBA")
        bg_rgba.paste(icon, (1, 1), icon)
        bg = bg_rgba.convert("RGB")
    out_path = os.path.join(ASSETS, "wizard-topbar.bmp")
    bg.save(out_path, "BMP")
    print("Saved:", out_path)


def build_sidebar_logo():
    w, h = 40, 40
    bg = Image.new("RGB", (w, h), (24, 23, 20))
    draw = ImageDraw.Draw(bg)
    draw.rounded_rectangle((0, 0, w - 1, h - 1), radius=8, outline=(52, 49, 44), width=1)
    if os.path.exists(ICON_PATH):
        icon = Image.open(ICON_PATH).convert("RGBA").resize((30, 30), Image.Resampling.LANCZOS)
        bg_rgba = bg.convert("RGBA")
        bg_rgba.paste(icon, (5, 5), icon)
        bg = bg_rgba.convert("RGB")
    out_path = os.path.join(ASSETS, "wizard-sidebar-logo.bmp")
    bg.save(out_path, "BMP")
    print("Saved:", out_path)


if __name__ == "__main__":
    build_hero_banner()
    build_topbar_icon()
    build_sidebar_logo()
