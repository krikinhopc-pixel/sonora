"""Gera o ícone do SONORA (PNG + ICO) sem depender de arquivos externos."""
import os
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.dirname(os.path.abspath(__file__))
S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# fundo arredondado
d.rounded_rectangle((0, 0, S - 1, S - 1), radius=112, fill=(10, 11, 15, 255))

# brilho diagonal
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
for i in range(S):
    t = i / S
    gd.line([(i, 0), (i - S, S)], fill=(124, 92, 255, int(22 + 26 * t)), width=1)
img = Image.alpha_composite(img, glow)
d = ImageDraw.Draw(img)

# barras do equalizador (gradiente roxo -> verde)
bars = [(0.34, 0.75), (0.44, 1.00), (0.54, 0.62), (0.64, 0.88)]
bw = 54
gap = 16
x0 = S // 2 - (len(bars) * bw + (len(bars) - 1) * gap) // 2
bottom = 352
for i, (_, h) in enumerate(bars):
    x = x0 + i * (bw + gap)
    top = bottom - int(210 * h)
    t = i / (len(bars) - 1)
    color = (int(124 + (49 - 124) * t), int(92 + (224 - 92) * t), int(255 + (184 - 255) * t), 255)
    d.rounded_rectangle((x, top, x + bw, bottom), radius=18, fill=color)

# nome
font_path = r"C:\Windows\Fonts\segoeuib.ttf"
try:
    font = ImageFont.truetype(font_path, 62)
except Exception:
    font = ImageFont.load_default()
text = "SONORA"
bb = d.textbbox((0, 0), text, font=font)
tw = bb[2] - bb[0]
d.text(((S - tw) / 2, 374), text, font=font, fill=(233, 236, 245, 255))

png = os.path.join(OUT, "icon.png")
ico = os.path.join(OUT, "icon.ico")
img.save(png)
img.save(ico, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("ok:", png, ico)
