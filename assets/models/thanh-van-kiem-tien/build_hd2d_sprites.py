#!/usr/bin/env python3
"""
Razor-Sharp 2x HD-2D Pixel Art Spritesheet & Portrait Builder
for Thanh Van Kiem Tien (Xianxia Sword Cultivator).

Extracts the canonical 4-direction chibi turnaround, flying sword-riding pose,
hand spirit sword, and 3/4 portrait from the reference model sheet into a
packed 528x528 RGBA spritesheet with zero background halo, crisp 1px dark
outlines, and seam-free articulated multi-frame animation synthesis.

Usage:
  python3 assets/models/thanh-van-kiem-tien/build_hd2d_sprites.py --ref /path/to/ref.jpg
"""

import argparse
import json
import math
import os
from collections import deque
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter


SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT_DIR = os.path.join(SCRIPT_DIR, "pixel_art")

# Output layout constants (2x HD-2D density)
CELL_W, CELL_H = 88, 104      # Logical 44x52 @ 2x
FLY_W, FLY_H = 152, 112       # Logical 76x56 @ 2x
PORT_W, PORT_H = 96, 96       # HUD 48x48 @ 2x
SHEET_W, SHEET_H = 528, 528
DIRS = ["down", "right", "up", "left"]
COLS = ["idle0", "idle1", "run0", "run1", "run2", "atk0"]

OUTLINE_COL = (15, 21, 36, 255)  # #0F1524 crisp dark-indigo outline


def bg_dist(rgb, bg):
    return math.sqrt(
        (rgb[0] - bg[0]) ** 2 + (rgb[1] - bg[1]) ** 2 + (rgb[2] - bg[2]) ** 2
    )


def luma(rgb):
    return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]


def find_turnaround_bboxes(im, bg=(13, 20, 33)):
    """Locate the 4 bottom-right turnaround chibi boxes dynamically."""
    w, h = im.size
    px = im.load()
    x0 = int(round(w * 0.498))
    y0 = int(round(h * 0.600))
    x1 = int(round(w * 0.990))
    y1 = int(round(h * 0.975))

    col_counts = []
    for x in range(x0, x1):
        c = 0
        for y in range(y0, y1):
            if bg_dist(px[x, y], bg) > 22:
                c += 1
        col_counts.append(c)

    segs = []
    in_seg = False
    s = 0
    min_w = max(16, int(round(w * 0.015)))
    for i, c in enumerate(col_counts):
        if c > 4 and not in_seg:
            s = i
            in_seg = True
        elif c <= 4 and in_seg:
            if i - s > min_w:
                sx, ex = x0 + s, x0 + i
                min_y, max_y = y1, y0
                for y in range(y0, y1):
                    for x in range(sx, ex):
                        if bg_dist(px[x, y], bg) > 22:
                            if y < min_y:
                                min_y = y
                            if y > max_y:
                                max_y = y
                            break
                segs.append((sx, min_y, ex, max_y + 1))
            in_seg = False
    if in_seg and len(col_counts) - s > min_w:
        sx, ex = x0 + s, x0 + len(col_counts)
        min_y, max_y = y1, y0
        for y in range(y0, y1):
            for x in range(sx, ex):
                if bg_dist(px[x, y], bg) > 22:
                    if y < min_y:
                        min_y = y
                    if y > max_y:
                        max_y = y
                    break
        segs.append((sx, min_y, ex, max_y + 1))
    return segs


def find_bbox(im, box, bg=(13, 20, 33), thresh=22):
    px = im.load()
    x0, y0, x1, y1 = box
    mx0, my0, mx1, my1 = x1, y1, x0, y0
    for y in range(y0, y1):
        for x in range(x0, x1):
            if bg_dist(px[x, y], bg) > thresh:
                if x < mx0:
                    mx0 = x
                if x > mx1:
                    mx1 = x
                if y < my0:
                    my0 = y
                if y > my1:
                    my1 = y
    return (mx0, my0, mx1 + 1, my1 + 1)


def is_cyan_glow(rgb, max_luma=68.0):
    """Detect translucent dark-cyan sword/swoosh glow while keeping hair, boots & bright blades."""
    r, g, b = rgb[:3]
    y = luma(rgb)
    return (
        r < 44
        and g < 96
        and b < 104
        and (g - r) >= 7
        and (g - r) >= (b - g)
        and y < max_luma
    )


def remove_background_clean(crop_rgb, bg_tol=26, inner_seed=12, inner_tol=22,
                            fringe_tol=38, strip_glow=False, glow_luma=68.0,
                            keep_largest_only=False, min_speckle=20):
    """Floodfill exterior + interior bg gaps + outer glow, strip speckles -> clean RGBA."""
    cw, ch = crop_rgb.size
    rgba = crop_rgb.convert("RGBA")
    p = rgba.load()

    corners = [p[0, 0][:3], p[cw - 1, 0][:3], p[0, ch - 1][:3], p[cw - 1, ch - 1][:3]]
    bg = (
        sum(c[0] for c in corners) / 4.0,
        sum(c[1] for c in corners) / 4.0,
        sum(c[2] for c in corners) / 4.0,
    )

    def should_strip(x, y, tol):
        rgb = p[x, y][:3]
        if bg_dist(rgb, bg) <= tol:
            return True
        if strip_glow and is_cyan_glow(rgb, max_luma=glow_luma):
            return True
        return False

    # 1. Exterior floodfill from borders
    visited = [[False] * cw for _ in range(ch)]
    q = deque()
    for x in range(cw):
        for y in (0, ch - 1):
            if not visited[y][x] and should_strip(x, y, bg_tol + 8):
                visited[y][x] = True
                q.append((x, y))
    for y in range(ch):
        for x in (0, cw - 1):
            if not visited[y][x] and should_strip(x, y, bg_tol + 8):
                visited[y][x] = True
                q.append((x, y))

    while q:
        cx, cy = q.popleft()
        p[cx, cy] = (0, 0, 0, 0)
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < cw and 0 <= ny < ch and not visited[ny][nx]:
                if should_strip(nx, ny, bg_tol):
                    visited[ny][nx] = True
                    q.append((nx, ny))

    # 2. Interior enclosed bg gaps (never strip sword interiors with glow check!)
    iq = deque()
    for y in range(1, ch - 1):
        for x in range(1, cw - 1):
            if p[x, y][3] == 0:
                continue
            if bg_dist(p[x, y][:3], bg) <= inner_seed:
                visited[y][x] = True
                iq.append((x, y))

    while iq:
        cx, cy = iq.popleft()
        p[cx, cy] = (0, 0, 0, 0)
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < cw and 0 <= ny < ch and p[nx, ny][3] > 0:
                if bg_dist(p[nx, ny][:3], bg) <= inner_tol:
                    iq.append((nx, ny))
                    p[nx, ny] = (0, 0, 0, 0)

    # 3. Clean 1px semi-dark fringe bordering transparency
    to_clear = []
    for y in range(ch):
        for x in range(cw):
            if p[x, y][3] == 0:
                continue
            rgb = p[x, y][:3]
            d = bg_dist(rgb, bg)
            glow_hit = strip_glow and is_cyan_glow(rgb, max_luma=glow_luma)
            if d >= fringe_tol and not glow_hit:
                continue
            has_trans = False
            max_nbr_luma = 0.0
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < cw and 0 <= ny < ch:
                    if p[nx, ny][3] == 0:
                        has_trans = True
                    else:
                        nl = luma(p[nx, ny][:3])
                        if nl > max_nbr_luma:
                            max_nbr_luma = nl
            if has_trans and (d < 28 or glow_hit or luma(rgb) + 14 < max_nbr_luma):
                to_clear.append((x, y))
    for x, y in to_clear:
        p[x, y] = (0, 0, 0, 0)

    # 4. Connected components cleanup (strips disconnected floating glow dots & JPEG dust)
    seen = [[False] * cw for _ in range(ch)]
    comps = []
    for y in range(ch):
        for x in range(cw):
            if p[x, y][3] == 0 or seen[y][x]:
                continue
            comp = []
            cq = deque([(x, y)])
            seen[y][x] = True
            while cq:
                cx, cy = cq.popleft()
                comp.append((cx, cy))
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < cw and 0 <= ny < ch and not seen[ny][nx] and p[nx, ny][3] > 0:
                        seen[ny][nx] = True
                        cq.append((nx, ny))
            comps.append(comp)

    if comps:
        max_len = max(len(c) for c in comps)
        for comp in comps:
            if keep_largest_only:
                drop = len(comp) < max_len
            else:
                drop = len(comp) < min_speckle
            if drop:
                for cx, cy in comp:
                    p[cx, cy] = (0, 0, 0, 0)

    return rgba


def premul_lanczos_resize(rgba, nw, nh):
    """Resize RGBA via premultiplied alpha so transparent bg never darkens opaque edges."""
    sw, sh = rgba.size
    src = rgba.load()
    premul = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    pp = premul.load()
    for y in range(sh):
        for x in range(sw):
            r, g, b, a = src[x, y]
            if a == 0:
                pp[x, y] = (0, 0, 0, 0)
            else:
                f = a / 255.0
                pp[x, y] = (int(round(r * f)), int(round(g * f)), int(round(b * f)), a)

    resized = premul.resize((nw, nh), Image.Resampling.LANCZOS)
    rp = resized.load()
    for y in range(nh):
        for x in range(nw):
            r, g, b, a = rp[x, y]
            if a == 0:
                rp[x, y] = (0, 0, 0, 0)
            elif a < 255:
                inv = 255.0 / a
                rp[x, y] = (
                    min(255, int(round(r * inv))),
                    min(255, int(round(g * inv))),
                    min(255, int(round(b * inv))),
                    a,
                )
    return resized


def add_selective_outline(img, outline_col=OUTLINE_COL, luma_thresh=56, blade_glow=False):
    """Add crisp 1px outer contour ONLY outside the silhouette (never inside interior pockets)."""
    w, h = img.size
    src = img.load()

    # Exterior transparency mask (prevents adding false outlines around internal seams)
    ext = [[False] * w for _ in range(h)]
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if src[x, y][3] == 0 and not ext[y][x]:
                ext[y][x] = True
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if src[x, y][3] == 0 and not ext[y][x]:
                ext[y][x] = True
                q.append((x, y))
    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h and not ext[ny][nx] and src[nx, ny][3] == 0:
                ext[ny][nx] = True
                q.append((nx, ny))

    out = img.copy()
    dst = out.load()
    for y in range(h):
        for x in range(w):
            if not ext[y][x]:
                continue
            nbrs = []
            for nx, ny in ((x, y - 1), (x, y + 1), (x - 1, y), (x + 1, y)):
                if 0 <= nx < w and 0 <= ny < h and src[nx, ny][3] >= 200:
                    nbrs.append(src[nx, ny])
            if not nbrs:
                continue
            brightest = max(nbrs, key=lambda c: luma(c[:3]))
            r, g, b, _ = brightest
            if blade_glow and g >= 168 and b >= 162 and (g - r) >= 32:
                dst[x, y] = (46, 138, 152, 255)
            elif luma(brightest[:3]) > luma_thresh:
                dst[x, y] = outline_col
    return out


def crisp_fit_sprite(rgba, target_w, target_h, pad_bottom=3, fixed_ref_h=None,
                     hard_alpha=115, sharpen_pct=130, blade_glow=False):
    """Crop tight, premul-resize uniformly, sharpen cleanly, threshold alpha, add 1px contour."""
    bbox = rgba.getbbox()
    if bbox:
        rgba = rgba.crop(bbox)
    sw, sh = rgba.size
    avail_w = target_w - 4
    avail_h = target_h - pad_bottom - 3
    if fixed_ref_h:
        scale = min(avail_w / sw, avail_h / fixed_ref_h)
    else:
        scale = min(avail_w / sw, avail_h / sh)
    nw = max(1, int(round(sw * scale)))
    nh = max(1, int(round(sh * scale)))

    resized = premul_lanczos_resize(rgba, nw, nh)

    alpha_ch = resized.split()[3]
    rgb_sharp = resized.convert("RGB").filter(
        ImageFilter.UnsharpMask(radius=0.7, percent=sharpen_pct, threshold=2)
    )
    rgb_sharp = ImageEnhance.Contrast(rgb_sharp).enhance(1.06)
    rgb_sharp = ImageEnhance.Color(rgb_sharp).enhance(1.08)

    r_s, g_s, b_s = rgb_sharp.split()
    merged = Image.merge("RGBA", (r_s, g_s, b_s, alpha_ch))
    mp = merged.load()
    for y in range(nh):
        for x in range(nw):
            r, g, b, a = mp[x, y]
            if a < hard_alpha:
                mp[x, y] = (0, 0, 0, 0)
            else:
                mp[x, y] = (r, g, b, 255)

    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    ox = (target_w - nw) // 2
    oy = target_h - pad_bottom - nh
    canvas.paste(merged, (ox, oy))
    return add_selective_outline(canvas, OUTLINE_COL, luma_thresh=56, blade_glow=blade_glow)


def _copy_band(src_px, dst_px, w, h, y0, y1, x0=0, x1=None, dx=0, dy=0):
    if x1 is None:
        x1 = w
    for y in range(max(0, y0), min(h, y1)):
        ny = y + dy
        if not (0 <= ny < h):
            continue
        for x in range(max(0, x0), min(w, x1)):
            c = src_px[x, y]
            if c[3] == 0:
                continue
            nx = x + dx
            if 0 <= nx < w:
                dst_px[nx, ny] = c


def _fill_vertical_seams(dst_px, w, h, y_start, y_end):
    """Continuously bridge any 1..4px horizontal seams between articulated bands."""
    for x in range(w):
        for y in range(max(1, y_start), min(h - 1, y_end)):
            if dst_px[x, y][3] > 0:
                continue
            # Check if bounded above and below within 4 pixels
            up_c = None
            for oy in range(1, 5):
                if y - oy >= 0 and dst_px[x, y - oy][3] > 0:
                    up_c = dst_px[x, y - oy]
                    break
            dn_c = None
            for oy in range(1, 5):
                if y + oy < h and dst_px[x, y + oy][3] > 0:
                    dn_c = dst_px[x, y + oy]
                    break
            if up_c is not None and dn_c is not None:
                dst_px[x, y] = dn_c


def _seal_interior_gaps(img):
    """Fill any leftover 1px interior holes bounded on at least 3 sides."""
    w, h = img.size
    out = img.copy()
    sp = img.load()
    dp = out.load()
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            if sp[x, y][3] > 0:
                continue
            nbrs = [sp[x, y - 1], sp[x, y + 1], sp[x - 1, y], sp[x + 1, y]]
            opaque = [c for c in nbrs if c[3] > 0]
            if len(opaque) >= 3:
                dp[x, y] = opaque[0]
    return out


def extract_spirit_sword(ref_im):
    """Extract clean glowing cyan-jade Jian (no star-dust sparkles) from floating sword."""
    w, h = ref_im.size
    # Tightly isolate middle upright floating spirit sword without neighboring swords
    box = (int(round(w * 0.352)), int(round(h * 0.175)), int(round(w * 0.396)), int(round(h * 0.398)))
    crop = ref_im.crop(box)
    clean = remove_background_clean(
        crop, bg_tol=28, inner_seed=10, inner_tol=20, fringe_tol=40,
        strip_glow=True, glow_luma=72.0, keep_largest_only=True
    )
    bb = clean.getbbox()
    if bb:
        clean = clean.crop(bb)
    # Upright mini-swords have pommel at top and blade tip at bottom; rotate 180° -> blade tip UP
    clean = clean.rotate(180, expand=True)
    sw, sh = clean.size
    scale = 40.0 / sh
    nw, nh = max(3, int(round(sw * scale))), 40
    resized = premul_lanczos_resize(clean, nw, nh)
    alpha_ch = resized.split()[3]
    rgb_s = resized.convert("RGB").filter(ImageFilter.UnsharpMask(radius=0.6, percent=135, threshold=2))
    r_s, g_s, b_s = rgb_s.split()
    sword = Image.merge("RGBA", (r_s, g_s, b_s, alpha_ch))
    sp = sword.load()
    for y in range(nh):
        for x in range(nw):
            r, g, b, a = sp[x, y]
            if a < 110:
                sp[x, y] = (0, 0, 0, 0)
            else:
                sp[x, y] = (r, g, b, 255)
    return add_selective_outline(sword, OUTLINE_COL, luma_thresh=52, blade_glow=True)


def synthesize_turnaround_frames(idle0, dir_name, sword_up):
    """Synthesize seam-free idle1, run0, run1, run2, atk0 from pristine 88x104 idle0."""
    w, h = idle0.size  # 88 x 104
    src = idle0.load()
    cx = w // 2  # 44

    bb = idle0.getbbox()
    top_y, bot_y = bb[1], bb[3]
    char_h = bot_y - top_y
    waist_y = top_y + int(round(char_h * 0.56))
    hem_y = top_y + int(round(char_h * 0.80))

    # --- 1. idle1: gentle calm breath (-1px upper body, 1px tail flutter) ---
    idle1 = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    p1 = idle1.load()
    _copy_band(src, p1, w, h, waist_y, h, dx=0, dy=0)
    _copy_band(src, p1, w, h, 0, waist_y, dx=0, dy=-1)
    _fill_vertical_seams(p1, w, h, waist_y - 3, waist_y + 3)
    if dir_name in ("right", "left", "up"):
        tail_x0, tail_x1 = (0, cx - 10) if dir_name == "right" else ((cx + 10, w) if dir_name == "left" else (cx - 12, cx + 12))
        tail_tmp = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        tp = tail_tmp.load()
        _copy_band(p1, tp, w, h, waist_y - 6, hem_y + 4, tail_x0, tail_x1, dx=(1 if dir_name == "left" else -1), dy=0)
        for y in range(waist_y - 6, min(h, hem_y + 4)):
            for x in range(tail_x0, tail_x1):
                if tp[x, y][3] > 0:
                    p1[x, y] = tp[x, y]
    idle1 = add_selective_outline(_seal_interior_gaps(idle1))

    # --- 2. run0, run1, run2: zero-seam, zero-ghost gait cycle ---
    def make_front_back_run(lift_side):
        im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        dp = im.load()
        if lift_side == 0:
            _copy_band(src, dp, w, h, waist_y + 6, h, dx=0, dy=-1)
            _copy_band(src, dp, w, h, 0, waist_y + 6, dx=0, dy=-3)
            _fill_vertical_seams(dp, w, h, waist_y, waist_y + 10)
        else:
            if lift_side < 0:
                _copy_band(src, dp, w, h, waist_y, h, 0, cx, dx=-1, dy=-3)
                _copy_band(src, dp, w, h, waist_y, h, cx, w, dx=0, dy=0)
                _copy_band(src, dp, w, h, 0, waist_y, dx=0, dy=-2)
                _copy_band(src, dp, w, h, waist_y - 16, waist_y + 10, 0, cx - 14, dx=-1, dy=-1)
                _copy_band(src, dp, w, h, waist_y - 16, waist_y + 10, cx + 14, w, dx=1, dy=1)
            else:
                _copy_band(src, dp, w, h, waist_y, h, 0, cx, dx=0, dy=0)
                _copy_band(src, dp, w, h, waist_y, h, cx, w, dx=1, dy=-3)
                _copy_band(src, dp, w, h, 0, waist_y, dx=0, dy=-2)
                _copy_band(src, dp, w, h, waist_y - 16, waist_y + 10, 0, cx - 14, dx=-1, dy=1)
                _copy_band(src, dp, w, h, waist_y - 16, waist_y + 10, cx + 14, w, dx=1, dy=-1)
            _fill_vertical_seams(dp, w, h, waist_y - 5, waist_y + 5)
        return add_selective_outline(_seal_interior_gaps(im))

    def make_side_run(stride):
        im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        dp = im.load()
        fwd = 1 if dir_name == "right" else -1
        if stride == 0:
            _copy_band(src, dp, w, h, waist_y + 8, h, dx=0, dy=-1)
            _copy_band(src, dp, w, h, 0, waist_y + 8, dx=0, dy=-3)
            if fwd > 0:
                _copy_band(src, dp, w, h, 26, hem_y, 0, cx - 10, dx=-2, dy=-3)
            else:
                _copy_band(src, dp, w, h, 26, hem_y, cx + 10, w, dx=2, dy=-3)
            _fill_vertical_seams(dp, w, h, waist_y + 2, waist_y + 12)
        else:
            # Progressive smooth shear for boots & lower hem (no duplicate overlapping legs!)
            boot_y = bot_y - 9
            if stride < 0:
                # Forward step: lean upper body +1 fwd, rear hem trails -1..-2, boots sheared clean
                for y in range(boot_y, h):
                    t = (y - boot_y) / max(1.0, (bot_y - boot_y))
                    _copy_band(src, dp, w, h, y, y + 1, dx=int(round(fwd * 3 * t)), dy=-1)
                _copy_band(src, dp, w, h, waist_y, boot_y, dx=0, dy=-1)
            else:
                # Reverse step: legs sweep subtly backward -3, upper sleeve swings forward
                for y in range(boot_y, h):
                    t = (y - boot_y) / max(1.0, (bot_y - boot_y))
                    _copy_band(src, dp, w, h, y, y + 1, dx=int(round(-fwd * 3 * t)), dy=-2)
                _copy_band(src, dp, w, h, waist_y, boot_y, dx=0, dy=-1)

            _copy_band(src, dp, w, h, 0, waist_y, dx=fwd, dy=-2)
            # Flutter trailing hair/ribbon behind head/back
            if fwd > 0:
                _copy_band(src, dp, w, h, 24, waist_y + 14, 0, cx - 9, dx=-2, dy=-2)
            else:
                _copy_band(src, dp, w, h, 24, waist_y + 14, cx + 9, w, dx=2, dy=-2)
            _fill_vertical_seams(dp, w, h, waist_y - 5, h - 2)
        return add_selective_outline(_seal_interior_gaps(im))

    if dir_name in ("down", "up"):
        run0 = make_front_back_run(-1)
        run1 = make_front_back_run(0)
        run2 = make_front_back_run(1)
    else:
        run0 = make_side_run(-1)
        run1 = make_side_run(0)
        run2 = make_side_run(1)

    # --- 3. atk0: forward lunge + glowing Spirit Sword held cleanly in hand ---
    atk0 = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ap = atk0.load()
    fwd = 1 if dir_name == "right" else (-1 if dir_name == "left" else 0)
    fdy = 1 if dir_name == "down" else (-1 if dir_name == "up" else 0)
    _copy_band(src, ap, w, h, waist_y, h, dx=0, dy=0)
    _copy_band(src, ap, w, h, 0, waist_y, dx=fwd * 2, dy=fdy - 1)
    _fill_vertical_seams(ap, w, h, waist_y - 5, waist_y + 5)
    atk0 = _seal_interior_gaps(atk0)

    if dir_name == "right":
        sw_rot = sword_up.rotate(-86, expand=True, resample=Image.Resampling.BICUBIC)
        # Hilt anchored around hand position (cx + 1, waist_y + 1)
        atk0.alpha_composite(sw_rot, (min(w - sw_rot.width, cx - 4), waist_y - 8))
    elif dir_name == "left":
        sw_rot = sword_up.rotate(86, expand=True, resample=Image.Resampling.BICUBIC)
        atk0.alpha_composite(sw_rot, (max(0, cx + 4 - sw_rot.width), waist_y - 8))
    elif dir_name == "down":
        # Held in character's right hand (viewer's left side cx - 22) sweeping down-front
        sw_rot = sword_up.rotate(138, expand=True, resample=Image.Resampling.BICUBIC)
        atk0.alpha_composite(sw_rot, (max(0, cx - 38), waist_y - 4))
    else:  # "up": right shoulder diagonal thrust upward-right
        sw_rot = sword_up.rotate(-38, expand=True, resample=Image.Resampling.BICUBIC)
        atk0.alpha_composite(sw_rot, (min(w - sw_rot.width, cx + 3), max(0, waist_y - 38)))

    atk0 = add_selective_outline(atk0, OUTLINE_COL, luma_thresh=56, blade_glow=True)

    return {
        "idle0": idle0,
        "idle1": idle1,
        "run0": run0,
        "run1": run1,
        "run2": run2,
        "atk0": atk0,
    }


def synthesize_fly1(fly0):
    """Synthesize smooth hover bob + trailing ribbon motion for fly1 from fly0."""
    w, h = fly0.size
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    src = fly0.load()
    dst = im.load()

    sword_y0 = int(round(h * 0.72))
    _copy_band(src, dst, w, h, sword_y0, h, dx=0, dy=0)
    _copy_band(src, dst, w, h, 0, sword_y0, dx=0, dy=-1)
    _fill_vertical_seams(dst, w, h, sword_y0 - 4, sword_y0 + 3)

    # Slight trailing wind flutter on upper-left hair & cyan ribbons
    tail_tmp = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    tp = tail_tmp.load()
    _copy_band(dst, tp, w, h, 4, int(round(h * 0.44)), 0, int(round(w * 0.46)), dx=-2, dy=-1)
    for y in range(4, int(round(h * 0.44))):
        for x in range(0, int(round(w * 0.46))):
            if tp[x, y][3] > 0:
                dst[x, y] = tp[x, y]

    im = _seal_interior_gaps(im)
    # Brighten interior blade core pixels slightly for subtle pulsing Sword Qi shimmer
    dp = im.load()
    for y in range(sword_y0, h):
        for x in range(w // 2, w):
            r, g, b, a = dp[x, y]
            if a > 0 and g > 180 and b > 170:
                dp[x, y] = (min(255, r + 18), min(255, g + 16), min(255, b + 14), 255)
    return add_selective_outline(im, OUTLINE_COL, luma_thresh=56, blade_glow=True)


def extract_portrait(ref_im):
    """Extract clean 96x96 3/4 portrait from top-right frame with zero border artifacts."""
    w, h = ref_im.size
    pb = find_bbox(
        ref_im,
        (int(round(w * 0.750)), int(round(h * 0.045)), int(round(w * 0.985)), int(round(h * 0.490))),
        thresh=22,
    )
    # Trim decorative outer frame lines cleanly while preserving full crown at top
    ix0 = pb[0] + int(round((pb[2] - pb[0]) * 0.068))
    ix1 = pb[2] - int(round((pb[2] - pb[0]) * 0.068))
    iy0 = pb[1] + int(round((pb[3] - pb[1]) * 0.024))
    side = ix1 - ix0
    iy1 = min(pb[3] - int(round((pb[3] - pb[1]) * 0.030)), iy0 + side)
    if iy1 - iy0 < side:
        side = iy1 - iy0
        cx = (ix0 + ix1) // 2
        ix0, ix1 = cx - side // 2, cx - side // 2 + side

    pcrop = ref_im.crop((ix0, iy0, ix1, iy0 + side)).convert("RGBA")
    pp = pcrop.load()
    # Sample pure slate background mid-left (safely away from hairpin & crown)
    amb = pp[8, side // 2][:3]
    corner_r = max(10, int(round(side * 0.085)))
    for cy in range(corner_r):
        for cx_ in range(corner_r):
            if cx_ + cy < corner_r:
                pp[cx_, cy] = (amb[0], amb[1], amb[2], 255)
                pp[side - 1 - cx_, cy] = (amb[0], amb[1], amb[2], 255)

    port = pcrop.resize((PORT_W, PORT_H), Image.Resampling.LANCZOS)
    rgb = port.convert("RGB").filter(ImageFilter.UnsharpMask(radius=0.6, percent=108, threshold=2))
    rgb = ImageEnhance.Contrast(rgb).enhance(1.04)
    return rgb.convert("RGBA")


def optimize_sheet_png(sheet_rgba, out_path, colors=256):
    """Save compact 256-color RGBA PNG cleanly."""
    q = sheet_rgba.quantize(colors=colors, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    q.save(out_path, format="PNG", optimize=True)


def build_all(ref_path, out_dir, compare_path=None):
    os.makedirs(out_dir, exist_ok=True)
    ref_im = Image.open(ref_path).convert("RGB")
    rw, rh = ref_im.size

    turn_boxes = find_turnaround_bboxes(ref_im)
    if len(turn_boxes) != 4:
        raise RuntimeError(f"Expected 4 turnaround sprites in {ref_path}, found {len(turn_boxes)}: {turn_boxes}")

    max_turn_h = max(b[3] - b[1] for b in turn_boxes)
    pad_crop = max(6, int(round(rw * 0.005)))

    turn_idles = {}
    for dname, bx in zip(DIRS, turn_boxes):
        crop = ref_im.crop((
            max(0, bx[0] - pad_crop),
            max(0, bx[1] - pad_crop),
            min(rw, bx[2] + pad_crop),
            min(rh, bx[3] + pad_crop),
        ))
        clean = remove_background_clean(
            crop, bg_tol=26, inner_seed=11, inner_tol=22, fringe_tol=38,
            strip_glow=False, keep_largest_only=False, min_speckle=16
        )
        turn_idles[dname] = crisp_fit_sprite(
            clean, CELL_W, CELL_H, pad_bottom=3, fixed_ref_h=max_turn_h, hard_alpha=115, sharpen_pct=135
        )

    sword_up = extract_spirit_sword(ref_im)

    fly_search = (
        int(round(rw * 0.440)),
        int(round(rh * 0.075)),
        int(round(rw * 0.758)),
        int(round(rh * 0.592)),
    )
    fly_box = find_bbox(ref_im, fly_search, thresh=24)
    fcrop = ref_im.crop((
        max(0, fly_box[0] - 8),
        max(0, fly_box[1] - 8),
        min(fly_search[2], fly_box[2] + 8),
        min(fly_search[3], fly_box[3] + 8),
    ))
    fclean = remove_background_clean(
        fcrop, bg_tol=28, inner_seed=10, inner_tol=20, fringe_tol=40,
        strip_glow=True, glow_luma=64.0, keep_largest_only=False, min_speckle=85
    )
    fly0 = crisp_fit_sprite(
        fclean, FLY_W, FLY_H, pad_bottom=4, fixed_ref_h=None, hard_alpha=110, sharpen_pct=125, blade_glow=True
    )
    fly1 = synthesize_fly1(fly0)

    portrait = extract_portrait(ref_im)

    # Assemble 528x528 spritesheet
    sheet = Image.new("RGBA", (SHEET_W, SHEET_H), (0, 0, 0, 0))
    for r_idx, dname in enumerate(DIRS):
        frames = synthesize_turnaround_frames(turn_idles[dname], dname, sword_up)
        for c_idx, cname in enumerate(COLS):
            sheet.paste(frames[cname], (c_idx * CELL_W, r_idx * CELL_H))

    sheet.paste(fly0, (0, 416))
    sheet.paste(fly1, (FLY_W, 416))
    sheet.paste(portrait, (304, 416))

    sheet_path = os.path.join(out_dir, "thanh_van_kiem_tien_spritesheet.png")
    sheet.save(sheet_path, format="PNG", optimize=True)
    raw_bytes = os.path.getsize(sheet_path)
    if raw_bytes > 115000:
        optimize_sheet_png(sheet, sheet_path, colors=256)
    final_bytes = os.path.getsize(sheet_path)

    # Build crisp 2x labeled showcase
    sc = 2
    pad_top = 24
    show_w, show_h = SHEET_W * sc, (SHEET_H + pad_top) * sc
    showcase = Image.new("RGBA", (show_w, show_h), (14, 21, 36, 255))
    bg_sheet = Image.new("RGBA", (SHEET_W, SHEET_H), (14, 21, 36, 255))
    bg_sheet.alpha_composite(sheet)
    showcase.paste(bg_sheet.resize((SHEET_W * sc, SHEET_H * sc), Image.Resampling.NEAREST), (0, pad_top * sc))
    draw = ImageDraw.Draw(showcase)
    for c_idx, cname in enumerate(COLS):
        draw.text((c_idx * CELL_W * sc + 8, 8), cname, fill=(255, 227, 122, 255))
    for r_idx, dname in enumerate(DIRS):
        draw.text((4, (r_idx * CELL_H + pad_top + 4) * sc), dname, fill=(125, 248, 255, 255))
    draw.text((8, (416 + pad_top) * sc - 16), "fly0 / fly1 (152x112) + portrait (96x96)", fill=(255, 227, 122, 255))
    showcase_path = os.path.join(out_dir, "thanh_van_kiem_tien_pixel_showcase.png")
    showcase.save(showcase_path, format="PNG", optimize=True)

    if compare_path:
        os.makedirs(os.path.dirname(os.path.abspath(compare_path)), exist_ok=True)
        cw, ch = 1040, 740
        cmp_im = Image.new("RGBA", (cw, ch), (15, 23, 38, 255))
        cd = ImageDraw.Draw(cmp_im)

        chibi_src = ref_im.crop((turn_boxes[0][0] - 8, turn_boxes[0][1] - 12, turn_boxes[3][2] + 8, turn_boxes[0][3] + 8)).convert("RGBA")
        chibi_src.thumbnail((560, 220), Image.Resampling.LANCZOS)
        cmp_im.paste(chibi_src, (20, 32))
        fly_src = fcrop.convert("RGBA")
        fly_src.thumbnail((220, 200), Image.Resampling.LANCZOS)
        cmp_im.paste(fly_src, (600, 32))
        port_src = ref_im.crop((int(round(rw * 0.77)), int(round(rh * 0.07)), int(round(rw * 0.96)), int(round(rh * 0.46)))).convert("RGBA")
        port_src.thumbnail((140, 180), Image.Resampling.LANCZOS)
        cmp_im.paste(port_src, (845, 32))
        cd.text((20, 10), "REFERENCE IMAGE 2 (Target Chibi Turnaround / Fly / Portrait)", fill=(255, 227, 122, 255))

        cd.text((20, 266), "EXTRACTED 2x HD-2D SPRITES (Dark Navy BG - equal scale compare + atk0)", fill=(125, 248, 255, 255))
        for idx, dname in enumerate(DIRS):
            spr = turn_idles[dname].resize((CELL_W * 2, CELL_H * 2), Image.Resampling.NEAREST)
            cmp_im.alpha_composite(spr, (10 + idx * 176, 286))
        fly_2x = fly0.resize((FLY_W * 2, FLY_H * 2), Image.Resampling.NEAREST)
        cmp_im.alpha_composite(fly_2x, (710, 280))

        cd.rectangle([16, 515, cw - 16, ch - 16], fill=(94, 158, 126, 255))
        cd.text((24, 521), "HALO & SEAM TEST ON BRIGHT TERRAIN (#5E9E7E) + run0/run1/run2 + atk0 + portrait", fill=(12, 22, 18, 255))
        x_cur = 24
        for r_idx, dname in enumerate(DIRS):
            spr = sheet.crop((0, r_idx * CELL_H, CELL_W, (r_idx + 1) * CELL_H))
            cmp_im.alpha_composite(spr, (x_cur, 560))
            x_cur += 90
        # Show run0, run1, run2 of right, plus atk0 of right/down/up, plus fly0, portrait
        for c_off, col_i in enumerate((2, 3, 4, 5)):
            f = sheet.crop((col_i * CELL_W, CELL_H, (col_i + 1) * CELL_W, 2 * CELL_H))
            cmp_im.alpha_composite(f, (400 + c_off * 88, 560))
        cmp_im.alpha_composite(fly0, (758, 555))
        cmp_im.alpha_composite(portrait, (918, 562))

        cmp_im.save(compare_path, format="PNG")

    print("@@JSON@@" + json.dumps({
        "ok": True,
        "spritesheet": sheet_path,
        "showcase": showcase_path,
        "sheet_size": [SHEET_W, SHEET_H],
        "raw_bytes": raw_bytes,
        "final_bytes": final_bytes,
        "turn_boxes": turn_boxes,
        "fly_box": fly_box,
    }))


def parse_args():
    p = argparse.ArgumentParser(description="Build crisp 2x HD-2D spritesheet for Thanh Van Kiem Tien")
    p.add_argument("--ref", required=True, help="Path to reference model sheet image")
    p.add_argument("--out-dir", default=DEFAULT_OUT_DIR, help="Output pixel_art directory")
    p.add_argument("--compare", default=None, help="Optional path for visual comparison/halo check PNG")
    return p.parse_args()


if __name__ == "__main__":
    args = parse_args()
    build_all(args.ref, args.out_dir, compare_path=args.compare)
