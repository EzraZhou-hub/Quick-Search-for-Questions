# -*- coding: utf-8 -*-
"""生成插件图标（无第三方依赖，纯 zlib 手写 PNG）。"""
import os
import struct
import zlib
import math

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")
SS = 4  # 超采样倍数


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def inside_round_rect(x, y, size, r):
    dx = abs(x - size / 2) - (size / 2 - r)
    dy = abs(y - size / 2) - (size / 2 - r)
    dx = max(dx, 0.0)
    dy = max(dy, 0.0)
    return dx * dx + dy * dy <= r * r


def inside_capsule(px, py, ax, ay, bx, by, r):
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    L = vx * vx + vy * vy
    t = 0.0 if L == 0 else max(0.0, min(1.0, (wx * vx + wy * vy) / L))
    dx, dy = px - (ax + t * vx), py - (ay + t * vy)
    return dx * dx + dy * dy <= r * r


def inside_sparkle(x, y, cx, cy, r):
    dx = abs(x - cx) / r
    dy = abs(y - cy) / r
    if dx > 1.2 or dy > 1.2:
        return False
    return math.sqrt(dx) + math.sqrt(dy) <= 1.22


def render(size):
    W = size * SS
    # 4x 画布，RGBA
    buf = bytearray(W * W * 4)
    c0 = (59, 130, 246)    # #3b82f6
    c1 = (124, 58, 237)    # #7c3aed
    r = 0.235 * W
    cx, cy = 0.425 * W, 0.415 * W
    r_out = 0.205 * W
    r_in = r_out - 0.062 * W
    hx0, hy0 = 0.575 * W, 0.565 * W
    hx1, hy1 = 0.745 * W, 0.735 * W
    hr = 0.052 * W
    sx, sy, sr = 0.805 * W, 0.205 * W, 0.115 * W

    for y in range(W):
        for x in range(W):
            px, py = x + 0.5, y + 0.5
            if not inside_round_rect(px, py, W, r):
                continue
            t = (x + y) / (2.0 * W)
            col = lerp(c0, c1, t)
            white = False
            d = math.hypot(px - cx, py - cy)
            if r_in <= d <= r_out:
                white = True
            if not white and inside_capsule(px, py, hx0, hy0, hx1, hy1, hr):
                white = True
            if not white and inside_sparkle(px, py, sx, sy, sr):
                white = True
            if white:
                col = (255, 255, 255)
            i = (y * W + x) * 4
            buf[i] = col[0]
            buf[i + 1] = col[1]
            buf[i + 2] = col[2]
            buf[i + 3] = 255

    # 下采样（盒式滤波，得到抗锯齿）
    rows = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            r_acc = g_acc = b_acc = a_acc = 0
            for dy in range(SS):
                for dx in range(SS):
                    i = ((y * SS + dy) * W + (x * SS + dx)) * 4
                    r_acc += buf[i]
                    g_acc += buf[i + 1]
                    b_acc += buf[i + 2]
                    a_acc += buf[i + 3]
            n = SS * SS
            row += bytes((r_acc // n, g_acc // n, b_acc // n, a_acc // n))
        rows.append(bytes(row))
    return size, size, rows


def write_png(path, w, h, rows):
    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    raw = b"".join(b"\x00" + r for r in rows)
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for s in (16, 32, 48, 128):
        w, h, rows = render(s)
        p = os.path.join(OUT, "icon%d.png" % s)
        write_png(p, w, h, rows)
        print("wrote", p)
