"""Маски живых снимков (public/js/living-photo.js): красный — небо, где плывут облака, зелёный — трава или вода, синий — близость к камере. Линии заданы в поле 640×360."""
import os, cv2, numpy as np
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/img/photo')
SCENES = {
    'mountains': dict(sky=[(0, 118), (110, 100), (240, 88), (360, 76), (470, 80), (560, 84), (640, 70)], ground=[(0, 182), (100, 212), (200, 256), (330, 292), (470, 360)], g=.55, near=(150, 330), soft=16),
    'almaty': dict(sky=[(0, 148), (60, 130), (130, 114), (260, 98), (330, 90), (420, 90), (520, 78), (560, 72), (640, 74)], ground=None, g=0, near=(110, 330), soft=12),
    'astana': dict(sky=[(0, 20), (640, 20)], ground=[(0, 286), (640, 286)], g=1, near=(200, 350), soft=8),
}
for name, s in SCENES.items():
    H, W = 270, 480; k = W / 640; m = np.zeros((H, W, 3), np.float32)
    p = np.array([(0, 0), *s['sky'], (640, 0)], np.float32) * k; sky = np.zeros((H, W), np.uint8); cv2.fillPoly(sky, [p.astype(np.int32)], 255); m[..., 2] = cv2.GaussianBlur(sky.astype(np.float32), (0, 0), s['soft'] * k)
    if name == 'astana': m[..., 2] = 0
    if s['ground']: q = np.array([*s['ground'], (640, 360), (0, 360)] if s['ground'][-1][0] == 640 else [*s['ground'], (0, 360)], np.float32) * k; g = np.zeros((H, W), np.uint8); cv2.fillPoly(g, [q.astype(np.int32)], 255); m[..., 1] = cv2.GaussianBlur(g.astype(np.float32), (0, 0), 6) * s['g']
    y = np.arange(H)[:, None] / k; m[..., 0] = np.clip((y - s['near'][0]) / (s['near'][1] - s['near'][0]), 0, 1) * 255
    cv2.imencode('.png', m.astype(np.uint8))[1].tofile(f'{OUT}/{name}_mask.png'); print(name)
