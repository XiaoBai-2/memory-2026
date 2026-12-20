#!/usr/bin/env python
"""生成长河页舞台开口遮罩：只让照片出现在左右帷幕之间。

帷幕内缘（亮红边右缘）由 public/images/stage-bg.webp (2400x1350) 采样得到，
左右对称；输出白 = 可见、透明 = 遮住的 RGBA 遮罩，边缘做一点羽化。
运行：python scripts/gen-stage-mask.py
"""
from pathlib import Path

from PIL import Image, ImageFilter

W, H = 2400, 1350
EDGE = {
    160: 362, 180: 359, 200: 355, 220: 351, 240: 345, 260: 339, 280: 336,
    300: 329, 320: 325, 340: 319, 360: 314, 380: 307, 400: 303, 420: 296,
    440: 290, 460: 283, 480: 276, 500: 270, 520: 263, 540: 252, 560: 246,
    580: 236, 600: 226, 620: 216, 640: 210, 660: 199, 680: 190, 700: 180,
    720: 176, 740: 173, 760: 171, 780: 171, 800: 175, 820: 175, 840: 181,
    860: 181, 880: 183, 900: 189, 920: 191, 940: 190, 960: 192, 980: 194,
    1000: 195, 1020: 197, 1040: 198, 1060: 198, 1080: 203, 1100: 215,
}


def left_edge_at(y: int) -> float:
    if y <= 160:
        return 362.0
    if y >= 1100:
        return 215.0
    if y in EDGE:
        return float(EDGE[y])
    keys = sorted(EDGE)
    lo = max(k for k in keys if k <= y)
    hi = min(k for k in keys if k >= y)
    t = (y - lo) / (hi - lo)
    return EDGE[lo] + (EDGE[hi] - EDGE[lo]) * t


def main() -> None:
    raw = [left_edge_at(y) for y in range(H)]

    # 高斯平滑（sigma≈10px），把检测噪点揉成顺滑的幕布弧线
    radius = 30
    sigma = 10.0
    kernel = [(-k * k) / (2 * sigma * sigma) for k in range(-radius, radius + 1)]
    weights = [pow(2.718281828, e) for e in kernel]
    total = sum(weights)
    weights = [w / total for w in weights]
    smooth = []
    for y in range(H):
        acc = 0.0
        for k, w in enumerate(weights):
            yy = min(H - 1, max(0, y + k - radius))
            acc += raw[yy] * w
        smooth.append(acc)

    mask = Image.new("L", (W, H), 0)
    pixels = mask.load()
    for y in range(H):
        # 边界往台口内收 6px：羽化中心正好落在幕布内缘上，照片从帘子后面渐显
        xl = int(round(smooth[y])) + 6
        for x in range(max(0, xl), min(W, W - xl)):
            pixels[x, y] = 255

    # 大羽化：边缘不再是一刀切的硬边，而是柔和地渐隐到帷幕里
    mask = mask.filter(ImageFilter.GaussianBlur(30))

    rgba = Image.new("RGBA", (W, H), (255, 255, 255, 0))
    rgba.putalpha(mask)
    out = Path(__file__).resolve().parent.parent / "public" / "images" / "stage-mask.png"
    rgba.save(out, optimize=True)
    print(f"wrote {out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
