# Generates public/mark.svg: the GHOST mark as a halftone dot grid.
# Usage: python3 scripts/dot-mark.py 3.8 public/mark.svg
import math, sys

# GHOST mark: M9 40V23a15 15 0 0 1 30 0v17l-7-5-8 5-8-5z, eyes at x18/x30, y22-27
step = float(sys.argv[1]) if len(sys.argv) > 1 else 3.0
out = sys.argv[2] if len(sys.argv) > 2 else "mark.svg"


def hem_y(x):
    # zigzag bottom edge: (9,40)->(16,35)->(24,40)->(32,35)->(39,40)
    pts = [(9, 40), (16, 35), (24, 40), (32, 35), (39, 40)]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x0 <= x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return 40


def inside(x, y):
    if x < 9 or x > 39:
        return False
    if y < 23:
        return (x - 24) ** 2 + (y - 23) ** 2 <= 15**2
    return y <= hem_y(x)


def eye(x, y):
    return (abs(x - 17.5) < 2.4 or abs(x - 30.5) < 2.4) and 19 < y < 28.5


dots = []
cols = int(30 / step) + 1
x0 = 24 - (cols - 1) * step / 2
y = 8 + step / 2
while y < 41:
    for i in range(cols):
        x = x0 + i * step
        if inside(x, y) and not eye(x, y):
            shade = 1 - max(0, y - 22) / 30
            r = step * (0.3 + 0.17 * shade)
            dots.append((x, y, r, shade))
    y += step

circles = "".join(
    f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{r:.2f}"'
    + (' fill="#ffb08f"' if y < 13 else "")
    + "/>"
    for x, y, r, s in dots
)
svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><g fill="#ff6b3d">{circles}</g></svg>\n'
open(out, "w").write(svg)
print(len(dots), "dots")
