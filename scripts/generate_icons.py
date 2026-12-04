#!/usr/bin/env python3
"""Generate local, dependency-light PWA icons for 词岸."""
from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def gradient(size: int, top=(13, 51, 45), bottom=(18, 73, 62)) -> Image.Image:
    image = Image.new("RGB", (size, size), top)
    pixels = image.load()
    for y in range(size):
        ratio = y / max(1, size - 1)
        color = tuple(round(top[i] + (bottom[i] - top[i]) * ratio) for i in range(3))
        for x in range(size):
            pixels[x, y] = color
    return image


def wave_points(width: int, height: int, y_base: float, amplitude: float, phase: float, cycles: float):
    points = []
    for x in range(-20, width + 21, 3):
        ratio = x / width
        y = y_base + math.sin(ratio * math.pi * 2 * cycles + phase) * amplitude
        points.append((x, y))
    return points


def draw_mark(size: int, rounded: bool, padding_ratio: float = 0.16) -> Image.Image:
    scale = 4
    s = size * scale
    image = gradient(s).convert("RGBA")
    draw = ImageDraw.Draw(image)
    pad = int(s * padding_ratio)
    mark_size = s - pad * 2

    # A quiet map contour behind the wave mark.
    ring = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ring)
    center = (int(s * 0.76), int(s * 0.24))
    rd.ellipse((center[0] - mark_size * 0.34, center[1] - mark_size * 0.34,
                center[0] + mark_size * 0.34, center[1] + mark_size * 0.34),
               outline=(221, 235, 154, 38), width=max(2, s // 220))
    rd.ellipse((center[0] - mark_size * 0.21, center[1] - mark_size * 0.21,
                center[0] + mark_size * 0.21, center[1] + mark_size * 0.21),
               outline=(221, 235, 154, 26), width=max(2, s // 260))
    image = Image.alpha_composite(image, ring)

    # Three cream/mint waves.
    lines = [
        (0.58, 0.055, 0.3, 1.02, (246, 241, 225, 255), max(9, s // 54)),
        (0.70, 0.055, 0.3, 1.02, (221, 235, 154, 255), max(8, s // 58)),
        (0.82, 0.045, 0.3, 1.02, (246, 241, 225, 100), max(4, s // 120)),
    ]
    for y_base, amplitude, phase, cycles, color, width in lines:
        points = wave_points(s, s, s * y_base, s * amplitude, phase, cycles)
        layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        ld.line(points, fill=color, width=width, joint="curve")
        image = Image.alpha_composite(image, layer)

    # A small sun / destination dot.
    sun_center = (int(s * 0.73), int(s * 0.22))
    sun_r = max(7, s // 54)
    sun_layer = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sun_layer)
    sd.ellipse((sun_center[0] - sun_r, sun_center[1] - sun_r,
                sun_center[0] + sun_r, sun_center[1] + sun_r), fill=(232, 117, 81, 255))
    image = Image.alpha_composite(image, sun_layer)

    if rounded:
        radius = int(s * 0.215)
        mask = Image.new("L", (s, s), 0)
        md = ImageDraw.Draw(mask)
        md.rounded_rectangle((0, 0, s - 1, s - 1), radius=radius, fill=255)
        image.putalpha(mask)

    return image.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    draw_mark(192, rounded=True).save(OUT / "icon-192.png", optimize=True)
    draw_mark(512, rounded=True).save(OUT / "icon-512.png", optimize=True)
    draw_mark(512, rounded=False, padding_ratio=0.22).save(OUT / "icon-512-maskable.png", optimize=True)
    draw_mark(180, rounded=True).save(OUT / "apple-touch-icon.png", optimize=True)

    favicon = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="15" fill="#0d332d"/>
<circle cx="47" cy="16" r="3.5" fill="#e87551"/>
<path d="M10 35c7-8 12-8 19 0s12 8 19 0" fill="none" stroke="#f6f1e1" stroke-width="3.4" stroke-linecap="round"/>
<path d="M10 45c7-8 12-8 19 0s12 8 19 0" fill="none" stroke="#ddeb9a" stroke-width="3.1" stroke-linecap="round"/>
<path d="M10 53c6-5 11-5 17 0s11 5 17 0" fill="none" stroke="#f6f1e1" stroke-opacity=".35" stroke-width="2" stroke-linecap="round"/>
</svg>"""
    (OUT / "favicon.svg").write_text(favicon, encoding="utf-8")
    print("Generated icons in", OUT)


if __name__ == "__main__":
    main()
