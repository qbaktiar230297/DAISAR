"""Настоящие фотографии для разделов: python photos.py SRC — SRC: папка с исходниками (имена в photos.json).
Кадр не меняется: только обрезка, размер и сжатие. Источник, автор и лицензия каждого снимка лежат в public/img/photo/sources.json и показаны на странице «Источники»."""
import sys, os, json, cv2, numpy as np
H = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(H, '../../public/img/photo'); os.makedirs(OUT, exist_ok=True)
def put(path, img, q): cv2.imencode('.webp', img, [cv2.IMWRITE_WEBP_QUALITY, q])[1].tofile(path)
def crop(im, box, ratio):
    h, w = im.shape[:2]; x0, y0, x1, y1 = [int(v * s) for v, s in zip(box, (w, h, w, h))]; im = im[y0:y1, x0:x1]; h, w = im.shape[:2]
    if w / h > ratio: nw = int(h * ratio); x = (w - nw) // 2; return im[:, x:x + nw]
    nh = int(w / ratio); y = (h - nh) // 2; return im[y:y + nh]
spec = json.load(open(os.path.join(H, 'photos.json'), encoding='utf-8')); src = sys.argv[1]; only = set(sys.argv[2:]); total = 0
for name, p in spec.items():
    if (only and name not in only) or 'file' not in p: continue            # medals собран из фотографий наград
    f = os.path.join(src, p['file'])
    if not os.path.exists(f): print('нет исходника:', name, p['file']); continue
    im = cv2.imdecode(np.fromfile(f, np.uint8), 1); big = crop(im, p.get('box', [0, 0, 1, 1]), p.get('ratio', 16 / 9)); w = min(p.get('width', 1280), big.shape[1]); big = cv2.resize(big, (w, round(w * big.shape[0] / big.shape[1])), interpolation=cv2.INTER_AREA); put(f'{OUT}/{name}.webp', big, p.get('q', 78))
    sq = crop(im, p.get('small', p.get('box', [0, 0, 1, 1])), 4 / 3); put(f'{OUT}/{name}-s.webp', cv2.resize(sq, (240, 180), interpolation=cv2.INTER_AREA), 80); total += os.path.getsize(f'{OUT}/{name}.webp')
json.dump({n: {k: p[k] for k in ('title', 'by', 'licence', 'page') if k in p} for n, p in spec.items()}, open(f'{OUT}/sources.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(len(spec), 'снимков', round(total / 1024), 'КБ')
