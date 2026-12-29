"""Вырезает настоящие награды, нашивки, погоны генералов и форму из официальных рисунков. Сами рисунки не перерисовываются.
Здесь только общие функции, сборка в build.py."""
import sys, os, cv2, numpy as np

def write(path, img, q):
    """cv2.imwrite не пишет в папки с кириллицей в пути."""
    os.makedirs(os.path.dirname(path), exist_ok=True); cv2.imencode('.webp', img, [cv2.IMWRITE_WEBP_QUALITY, q])[1].tofile(path)

def solid(im, white=238, line=9, close=0):
    """Маска предмета на белом фоне. Размерные линии тоньше line пикселей отбрасываются."""
    m = (im.min(2) < white).astype(np.uint8)
    if close: m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((close, close), np.uint8))
    core = cv2.morphologyEx(m, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (line, line)))
    return cv2.dilate(core, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (line // 2 + 1, line // 2 + 1))) & m

def fill(m, above=0.0):
    """Закрывает белые места внутри предмета. above — верхняя доля, где просветы настоящие (рамка колодки)."""
    ys = np.where(m.any(1))[0]; top = ys[0] + (ys[-1] - ys[0]) * above; k, lab, st, c = cv2.connectedComponentsWithStats((1 - np.pad(m, 1)).astype(np.uint8), connectivity=4); out = np.pad(m, 1); edge = lab[0, 0]
    for i in range(1, k):
        if i != edge and c[i][1] > top: out[lab == i] = 1
    return out[1:-1, 1:-1]

def biggest(m, n=1):
    k, lab, st, _ = cv2.connectedComponentsWithStats(m); order = np.argsort(-st[1:, 4])[:n] + 1; return np.isin(lab, order).astype(np.uint8), [st[i][:4] for i in order]

def save(im, m, path, height=None, width=None, q=88, pad=2, soft=1.0):
    ys, xs = np.where(m > 0); y0, y1, x0, x1 = max(0, ys.min() - pad), ys.max() + pad + 1, max(0, xs.min() - pad), xs.max() + pad + 1
    a = cv2.GaussianBlur(cv2.erode(m, np.ones((3, 3), np.uint8)).astype(np.float32), (0, 0), soft)[y0:y1, x0:x1]; c = im[y0:y1, x0:x1].astype(np.float32); s = (height / c.shape[0]) if height else (width / c.shape[1]); s = min(s, 1.0)
    p = np.dstack([c * a[..., None], a * 255]); size = (max(1, round(c.shape[1] * s)), max(1, round(c.shape[0] * s))); p = cv2.resize(p, size, interpolation=cv2.INTER_AREA); al = np.maximum(p[..., 3:] / 255, 1e-3); p[..., :3] /= al
    write(path, np.clip(p, 0, 255).astype(np.uint8), q); return size

def flood(im, tol, seeds=8):
    """Фон фотографии: заливка от краёв с допуском, внутрь предмета она не проходит."""
    h, w = im.shape[:2]; z = np.zeros((h + 2, w + 2), np.uint8); b = cv2.bilateralFilter(im, 7, 30, 5)
    for x, y in [(int(w * i / seeds), j) for i in range(1, seeds) for j in (1, h - 2)] + [(j, int(h * i / seeds)) for i in range(1, seeds) for j in (1, w - 2)]:
        if z[y + 1, x + 1] == 0: cv2.floodFill(b.copy(), z, (x, y), 0, (tol,) * 3, (tol,) * 3, cv2.FLOODFILL_MASK_ONLY | (255 << 8) | 4)
    m = cv2.morphologyEx((z[1:-1, 1:-1] == 0).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8)); k, lab, st, _ = cv2.connectedComponentsWithStats(m)
    return np.isin(lab, [i for i in range(1, k) if st[i][4] > .03 * st[1:, 4].max()]).astype(np.uint8)            # лента и сама медаль могут соединяться одним тонким кольцом

AWARDS = {12: 'ardager', 13: 'quqyq-tartibi', 14: 'baitasov', 15: 'qaj-damytu', 31: 'minsiz-1', 32: 'minsiz-2', 33: 'dostyq', 45: 'qurmetti', 46: 'uzdigi', 47: 'qaj-uzdigi'}
