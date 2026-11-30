# -*- coding: utf-8 -*-
"""Gera assets/wallpaper.jpg — arte escura do SONORA (1920x1080)."""
import math
import os
import random
from PIL import Image, ImageDraw, ImageFilter

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "assets", "wallpaper.jpg")
W, H = 1920, 1080

# ---------- gradiente de fundo (gerado pequeno e ampliado) ----------
sw, sh = 480, 270
small = Image.new("RGB", (sw, sh))
px = small.load()
cx, cy = sw * 0.62, sh * 0.44
maxd = math.hypot(sw, sh)
for y in range(sh):
    for x in range(sw):
        d = math.hypot((x - cx) * 1.05, (y - cy)) / maxd
        t = min(1.0, d * 1.9)
        # núcleo violeta -> borda quase preta
        r = int(26 * (1 - t) + 6 * t + 46 * max(0.0, 0.55 - d) ** 1.6)
        g = int(14 * (1 - t) + 6 * t + 12 * max(0.0, 0.5 - d) ** 1.7)
        b = int(52 * (1 - t) + 8 * t + 78 * max(0.0, 0.55 - d) ** 1.5)
        # brilho teal no canto inferior esquerdo
        dt = math.hypot(x - sw * 0.12, y - sh * 0.92) / (sw * 0.55)
        if dt < 1:
            k = (1 - dt) ** 2.6
            g += int(58 * k)
            b += int(52 * k)
        px[x, y] = (min(255, r), min(255, g), min(255, b))

img = small.resize((W, H), Image.BICUBIC).filter(ImageFilter.GaussianBlur(1.2))

# ---------- anéis de som ----------
rings = Image.new("RGBA", (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(rings)
ccx, ccy = W * 0.6, H * 0.46
random.seed(7)

# halo central
for i in range(9):
    rad = 220 - i * 22
    d.ellipse([ccx - rad, ccy - rad * 0.92, ccx + rad, ccy + rad * 0.92],
              fill=(120, 80, 220, 10))

for i in range(26):
    rad = 70 + i * 44 + random.uniform(-6, 6)
    width = 2 if i % 3 else 3
    a = max(14, int(210 * (1 - i / 27.0) ** 1.15))
    if i % 2 == 0:
        col = (178, 142, 255, a)
    else:
        col = (96, 236, 224, int(a * 0.85))
    d.ellipse([ccx - rad, ccy - rad * 0.92, ccx + rad, ccy + rad * 0.92], outline=col, width=width)

# arcos parciais para dar movimento
for i in range(10):
    rad = 150 + i * 118
    a = max(10, int(120 * (1 - i / 11.0)))
    col = (210, 190, 255, a)
    start = -60 + i * 9
    d.arc([ccx - rad, ccy - rad * 0.92, ccx + rad, ccy + rad * 0.92], start, start + 74, fill=col, width=2)

glow = rings.filter(ImageFilter.GaussianBlur(14))
rings = rings.filter(ImageFilter.GaussianBlur(0.7))
img = Image.alpha_composite(img.convert("RGBA"), glow)
img = Image.alpha_composite(img, rings)

# ---------- assinatura ----------
try:
    from PIL import ImageFont
    big = ImageFont.truetype("C:/Windows/Fonts/segoeuil.ttf", 104)
    small = ImageFont.truetype("C:/Windows/Fonts/segoeuil.ttf", 27)
    txt = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    td = ImageDraw.Draw(txt)
    td.text((132, H - 232), "S O N O R A", font=big, fill=(232, 226, 255, 165))
    td.text((138, H - 108), "music player", font=small, fill=(150, 200, 225, 105))
    halo = txt.filter(ImageFilter.GaussianBlur(18))
    img = Image.alpha_composite(img, halo)
    img = Image.alpha_composite(img, txt)
except Exception as exc:
    print("sem fonte:", exc)

# ---------- vinheta ----------
vig = Image.new("L", (W, H), 0)
dv = ImageDraw.Draw(vig)
for y in range(0, H, 2):
    for x in range(0, W, 2):
        dx = (x - W / 2) / (W / 2)
        dy = (y - H / 2) / (H / 2)
        v = min(1.0, (dx * dx + dy * dy) * 0.62)
        dv.point((x, y), fill=int(150 * v))
        dv.point((x + 1, y), fill=int(150 * v))
        dv.point((x, y + 1), fill=int(150 * v))
        dv.point((x + 1, y + 1), fill=int(150 * v))
vig = vig.filter(ImageFilter.GaussianBlur(40))
dark = Image.new("RGBA", (W, H), (0, 0, 0, 255))
dark.putalpha(vig)
img = Image.alpha_composite(img, dark)

# ---------- grão ----------
grain = Image.new("L", (W, H))
gp = grain.load()
random.seed(21)
for y in range(H):
    for x in range(W):
        gp[x, y] = 118 + random.randint(-22, 22)
img = Image.blend(img.convert("RGB"), grain.convert("RGB"), 0.045)

os.makedirs(os.path.join(BASE, "assets"), exist_ok=True)
img.convert("RGB").save(OUT, "JPEG", quality=92, optimize=True, progressive=True)
print("OK", OUT, os.path.getsize(OUT), "bytes")
