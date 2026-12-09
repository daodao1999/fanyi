#!/usr/bin/env python3
"""生成扩展图标：蓝色圆角方块 + 白色“译”字。"""
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src", "icons")
os.makedirs(OUT, exist_ok=True)

S = 512
RADIUS = 112
FONT_PATH = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_gradient():
    top = (79, 139, 255)
    bottom = (29, 78, 216)
    img = Image.new("RGB", (S, S))
    px = img.load()
    for y in range(S):
        t = y / (S - 1)
        c = lerp(top, bottom, t)
        for x in range(S):
            # 轻微的横向提亮，让渐变更有层次
            k = 0.12 * (1 - x / (S - 1))
            px[x, y] = lerp(c, (255, 255, 255), k)
    return img


def main():
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=RADIUS, fill=255)

    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    out.paste(make_gradient(), (0, 0), mask)

    draw = ImageDraw.Draw(out)
    font = ImageFont.truetype(FONT_PATH, 306, index=0)
    text = "译"
    bbox = draw.textbbox((0, 0), text, font=font)
    w = bbox[2] - bbox[0]
    h = bbox[3] - bbox[1]
    x = (S - w) / 2 - bbox[0]
    y = (S - h) / 2 - bbox[1]

    # 柔和阴影
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.text((x + 2, y + 10), text, font=font, fill=(10, 30, 80, 90))
    out.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(8)))

    draw = ImageDraw.Draw(out)
    draw.text((x, y), text, font=font, fill=(255, 255, 255, 255))

    for size in (16, 32, 48, 128):
        icon = out.resize((size, size), Image.LANCZOS)
        icon.save(os.path.join(OUT, f"icon{size}.png"))

    out.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, "icon256.png"))
    print("icons written to", OUT)


if __name__ == "__main__":
    main()
