"""Погоны сотрудников полиции по приказу МВД РК от 15.07.2026 № 499 (рисунки 53, 54, 58, 59, размеры на рисунках 67–72).
python boards.py EMBLEM.jpg PLAIN.png OUT  — EMBLEM: эмблема МВД на светлом фоне, PLAIN: рисунок погона рядового (из него берётся тканый узор вокруг эмблемы).
Все числа ниже в миллиметрах. Генеральские погоны не рисуются: они вырезаются из рисунков 48, 49 и 50 (см. cut.py)."""
import sys, os, cv2, numpy as np
from cut import write
MM = 12                              # рабочий масштаб, точек на миллиметр; готовая картинка вдвое мельче
W, H = 50, 130
rng = np.random.default_rng(7)
GOLD = [(70, 52, 10), (176, 138, 30), (222, 184, 52), (255, 238, 150)]
SILVER = [(92, 94, 100), (158, 160, 166), (204, 206, 210), (250, 251, 253)]
TURQ = (86, 200, 214)

def blank(v=0.0): return np.full((H * MM, W * MM), v, np.float32)
def poly(points):
    m = np.zeros((H * MM, W * MM), np.uint8)
    cv2.fillPoly(m, [np.round(np.array(points) * MM * 16).astype(np.int32)], 255, cv2.LINE_AA, 4)
    return m.astype(np.float32) / 255
def arch(inset):
    r = W / 2 - inset; a = np.linspace(np.pi, 2 * np.pi, 180)
    top = np.stack([W / 2 + r * np.cos(a), W / 2 + r * np.sin(a)], 1)
    return poly(np.vstack([top, [[W - inset, H], [inset, H]]]))
def noise(grain, seed_scale=1.0):
    h, w = int(H / grain), int(W / grain)
    n = rng.random((h, w)).astype(np.float32)
    return cv2.resize(n, (W * MM, H * MM), interpolation=cv2.INTER_CUBIC)
def ramp(v, stops):
    v = np.clip(v, 0, 1) * (len(stops) - 1); i = np.minimum(v.astype(int), len(stops) - 2); f = (v - i)[..., None]; s = np.array(stops, np.float32)
    return s[i] * (1 - f) + s[i + 1] * f
GLIT = 0.62 * noise(.34) + 0.38 * noise(.8)
GLIT = np.clip((GLIT - .5) * 1.7 + .52, 0, 1)
Y, X = np.mgrid[0:H * MM, 0:W * MM].astype(np.float32) / MM

def over(img, color, mask):
    c = np.array(color, np.float32) if isinstance(color, tuple) else color
    return img * (1 - mask[..., None]) + c * mask[..., None]
def shade(img, mask, dx=.35, dy=.55, blur=.55, alpha=.5):
    m = cv2.GaussianBlur(np.roll(mask, (int(dy * MM), int(dx * MM)), (0, 1)), (0, 0), blur * MM)
    return img * (1 - alpha * m[..., None])

def field(metal, ornament):
    """Чернильно-синее поле: ткань «в ёлочку» и рельефный узор вокруг эмблемы."""
    img = np.empty((H * MM, W * MM, 3), np.float32); img[:] = (31, 47, 86)
    col = np.floor((X - W / 2 + 1.8) / 3.6); way = np.where(col % 2 == 0, 1, -1); d = (Y + way * (X % 3.6) * .62) / .62
    thread = .5 + .5 * np.sin(d * 2 * np.pi); below = np.clip((Y - (47 - .885 * np.abs(X - W / 2)) + 3) / 4, 0, 1)
    img *= (1 + (thread - .5) * .17 * (.35 + .65 * below))[..., None]
    img *= (1 + (noise(.16) - .5) * .10)[..., None]
    img *= (.80 + .24 * np.clip(1 - np.abs(X - W / 2) / 19.5, 0, 1) ** .6)[..., None]
    img *= ornament[..., None]
    edge = arch(0); inner = arch(1.5); f = arch(4.5)
    out = over(np.zeros_like(img) + np.array((21, 38, 52), np.float32), (24, 44, 60), edge)
    out *= (1 + (noise(.2) - .5) * .12)[..., None]
    tube = np.clip(1 - np.abs(((W / 2 - np.hypot(X - W / 2, np.minimum(Y - W / 2, 0))) - 3) / 1.5), 0, 1)
    out = over(out, ramp(GLIT * .75 + tube * .25, GOLD if metal == 'gold' else SILVER), inner)
    img = shade(img, inner - f, dx=0, dy=.1, blur=.7, alpha=.45)
    return over(out, img, f), edge

def stripe(img, x, sign):
    """Просвет 4 мм: верхний край повторяет «галку» ткани с вершиной в 47 мм."""
    top = lambda p: 47 - .885 * abs(p - W / 2)
    pts = [[x - 2, H], [x - 2, top(x - 2)]] + ([[x, 47]] if sign == 0 else []) + [[x + 2, top(x + 2)], [x + 2, H]]
    m = poly(pts); u = X - x; rib = (Y + (np.abs(u) if sign == 0 else sign * u) * .885 * (-1 if sign == 0 else 1)) / 2.3
    line = np.clip(1 - np.abs((rib % 1) - .5) / .16, 0, 1); body = np.zeros_like(img) + np.array(TURQ, np.float32)
    body *= (1 - .42 * line)[..., None]; body *= (1 + (thr := (.5 + .5 * np.sin(X * 2 * np.pi / .42))) * .05 - .02)[..., None]
    return over(shade(img, m, .1, .25, .3, .35), body, m)

def bar(img, bottom, height):
    y1 = H - bottom; m = poly([[10, y1 - height], [40, y1 - height], [40, y1], [10, y1]])
    rib = (Y - y1 + np.abs(X - W / 2) * .62) / 1.75; line = np.clip(1 - np.abs((rib % 1) - .5) / .17, 0, 1)
    body = np.zeros_like(img) + np.array(TURQ, np.float32); body *= (1 - .36 * line)[..., None]; body *= (1 + .05 * np.sin(X * 2 * np.pi / .42))[..., None]
    return over(shade(img, m, .1, .35, .35, .4), body, m)

def star(img, x, bottom, size, metal):
    """Пятиконечная звезда: у каждого луча одна грань гладкая, вторая с блеском."""
    cy, R = H - bottom, size / 1.902; r = R * .40; a = -np.pi / 2; P = []
    for i in range(10): q = R if i % 2 == 0 else r; P.append([x + q * np.cos(a + i * np.pi / 5), cy + q * np.sin(a + i * np.pi / 5)])
    whole = poly(P); img = shade(img, whole, .35, .6, .5, .6)
    for i in range(10):
        m = poly([[x, cy], P[i], P[(i + 1) % 10]]); light = i % 2 == 1; ang = np.arctan2(*(np.mean([P[i], P[(i + 1) % 10]], 0) - [x, cy])[::-1]); lit = .5 + .5 * np.cos(ang - np.radians(-125))
        if metal == 'gold': c = ramp(GLIT * .55 + .10 + .2 * lit, GOLD) if not light else np.zeros_like(img) + np.array((255, 203, 58), np.float32) * (.86 + .16 * lit)
        else: c = np.zeros_like(img) + np.array((226, 228, 232) if light else (150, 153, 160), np.float32) * (.86 + .18 * lit)
        img = over(img, c, m)
    rim = np.clip(whole - cv2.erode(whole, np.ones((3, 3), np.uint8), iterations=max(1, int(.10 * MM))), 0, 1)
    return over(img, (150, 112, 20) if metal == 'gold' else (108, 112, 120), rim * .55)

def emblem(img, em, metal):
    h = int(16 * MM); e = cv2.resize(em, (int(em.shape[1] * h / em.shape[0]), h), interpolation=cv2.INTER_AREA).astype(np.float32); a = e[..., 3] / 255; c = e[..., :3]
    hsv = cv2.cvtColor(c.astype(np.uint8), cv2.COLOR_RGB2HSV); blue = ((hsv[..., 0] > 85) & (hsv[..., 0] < 130) & (hsv[..., 1] > 90)).astype(np.float32); blue = cv2.GaussianBlur(blue, (0, 0), .8)
    lum = c.mean(2) / 255; tone = ramp(np.clip(lum * 1.15 - .1, 0, 1), GOLD if metal == 'gold' else SILVER) if metal != 'gold' else c * np.array((1.0, .96, .8), np.float32)
    c = tone * (1 - blue[..., None]) + np.array((96, 196, 212), np.float32) * (.55 + .5 * lum[..., None]) * blue[..., None]
    y0 = int(23 * MM - h / 2); x0 = int(W / 2 * MM - e.shape[1] / 2); full = np.zeros((H * MM, W * MM), np.float32); full[y0:y0 + h, x0:x0 + e.shape[1]] = a; layer = np.zeros((H * MM, W * MM, 3), np.float32); layer[y0:y0 + h, x0:x0 + e.shape[1]] = c
    return over(shade(img, full, .25, .45, .4, .6), np.clip(layer, 0, 255), full)

RANKS = {
    'ryadovoi': {}, 'mladshii-serzhant': {'bars': [(15, 7), (25, 7)]}, 'serzhant': {'bars': [(15, 7), (25, 7), (35, 7)]},
    'starshii-serzhant': {'bars': [(15, 10)]}, 'starshina': {'bars': [(15, 10), (28, 7)]},
    'mladshii-leitenant': {'one': 1, 'stars': [(25, 55, 14)]}, 'leitenant': {'one': 1, 'stars': [(14.4, 25, 14), (35.6, 25, 14)]},
    'starshii-leitenant': {'one': 1, 'stars': [(14.4, 25, 14), (35.6, 25, 14), (25, 45, 14)]},
    'kapitan': {'one': 1, 'stars': [(14.4, 25, 14), (35.6, 25, 14), (25, 45, 14), (25, 65, 14)]},
    'maior': {'two': 1, 'stars': [(25, 55, 18)]}, 'podpolkovnik': {'two': 1, 'stars': [(14, 30, 18), (36, 30, 18)]}, 'polkovnik': {'two': 1, 'stars': [(14, 30, 18), (36, 30, 18), (25, 55, 18)]},
}

def main(emblem_file, plain_file, out):
    os.makedirs(out, exist_ok=True)
    src = cv2.cvtColor(cv2.imread(emblem_file), cv2.COLOR_BGR2RGB); far = np.abs(src.astype(int) - src[4, 4]).max(2); mask = np.zeros((src.shape[0] + 2, src.shape[1] + 2), np.uint8); bg = src.copy()
    cv2.floodFill(bg, mask, (4, 4), (0, 0, 0), (9, 9, 9), (9, 9, 9), cv2.FLOODFILL_MASK_ONLY | (255 << 8)); a = 255 - mask[1:-1, 1:-1]; a = cv2.GaussianBlur(cv2.erode(a, np.ones((3, 3), np.uint8)), (0, 0), .9); ys, xs = np.where(a > 128); em = np.dstack([src, a])[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    # рельефный узор вокруг эмблемы: только форма, яркость берётся относительно соседнего фона
    p = cv2.imread(plain_file); g = p.max(2); cols = np.where((g < 120).sum(0) > g.shape[0] * .25)[0]; run = cols[:np.argmax(np.diff(cols) > 4) + 1] if (np.diff(cols) > 4).any() else cols; x0, x1 = run[0], run[-1]; rows = np.where(g[:, (x0 + x1) // 2] < 120)[0]; y0 = rows[0]
    k = (x1 - x0) / W; top = cv2.cvtColor(p[y0:y0 + int(48 * k), x0:x1], cv2.COLOR_BGR2GRAY).astype(np.float32); rel = cv2.GaussianBlur(top, (0, 0), k * .12) / (cv2.GaussianBlur(top, (0, 0), k * 2.4) + 1); rel = cv2.resize(rel, (W * MM, int(48 * MM))); orn = blank(1.0); orn[:rel.shape[0]] = np.clip(1 + (rel - 1) * 1.1, .72, 1.18)
    away = np.clip((np.hypot(X - W / 2, Y - 23) - 9.5) / 1.5, 0, 1) * np.clip((46 - Y) / 3, 0, 1); orn = 1 + (orn - 1) * away * arch(6)
    for kind, metal in (('parade', 'gold'), ('daily', 'silver')):
        base, edge = field(metal, orn)
        for name, spec in RANKS.items():
            img = base.copy()
            if spec.get('one'): img = stripe(img, 25, 0)
            if spec.get('two'): img = stripe(stripe(img, 14, 1), 36, -1)
            for b in spec.get('bars', []): img = bar(img, *b)
            for s in spec.get('stars', []): img = star(img, *s, metal)
            img = emblem(img, em, metal); rgba = np.dstack([np.clip(img, 0, 255)[..., ::-1], edge * 255]).astype(np.float32); rgba[..., :3] *= edge[..., None]
            for suffix, px in (('', 6), ('-s', 2)):
                s = cv2.resize(rgba, (W * px, H * px), interpolation=cv2.INTER_AREA); al = np.maximum(s[..., 3:] / 255, 1e-3); s[..., :3] = s[..., :3] / al
                if px == 2: s[..., :3] = s[..., :3] + .5 * (s[..., :3] - cv2.GaussianBlur(s[..., :3], (0, 0), .8))
                write(f'{out}/{name}-{kind}{suffix}.webp', np.clip(s, 0, 255).astype(np.uint8), 86 if px > 2 else 90)
        print(kind, 'готово', flush=True)

if __name__ == '__main__': main(*sys.argv[1:4])
