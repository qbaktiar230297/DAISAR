"""Собирает public/img/mvd из подготовленных рисунков: python build.py UP COMMONS FORM OUT
UP: out/ (награды и погоны, увеличены в 4 раза) и out2/ (нашивки pN_i, обратные стороны rN); COMMONS: фотографии Викисклада; FORM: рисунки приказа № 499 без увеличения."""
import sys, os, cv2, numpy as np
from cut import solid, biggest, fill, flood, save, write, AWARDS

PATCHES = {'108_0': 'astana', '109_0': 'almaty-qalasy', '109_1': 'shymkent', '109_2': 'abai', '109_3': 'aqmola', '110_0': 'aqtobe', '110_1': 'almaty', '111_0': 'atyrau', '111_1': 'shygys',
           '112_0': 'jambyl', '112_1': 'jetisu', '112_2': 'batys', '112_3': 'qaragandy', '113_0': 'qyzylorda', '113_1': 'qostanai', '113_2': 'mangystau', '113_3': 'pavlodar', '114_0': 'soltustik', '114_1': 'turkistan', '114_2': 'ulytau',
           '115_0': 'patrol', '115_1': 'inspector', '116_0': 'field', '104_0': 'chevron-parade', '103_0': 'chevron-daily', '124_0': 'cap'}
PHOTOS = {'Medal_10_let_MVD.jpg': 'police-10', '20_years_police_RK.jpg': 'police-20', 'KZ_Veteran_MVD.jpg': 'ardager-old', 'KZ_Medal_For_difference_in_law_and_order_maintenance.jpg': 'quqyq-tartibi-old', 'KZ_Honorary_Worker_of_the_internal_affairs_bodies.jpg': 'qurmetti-photo', 'Otl_org_VN.png': 'uzdigi-1'}
UNIFORMS = [5, 6, 7, 11, 15, 16, 17, 18, 20, 21, 22, 23, 25, 27, 30, 31, 32, 33, 35, 36, 38, 39, 40, 42, 43, 44, 46, 47, 143]

def slits(m):
    """Белые полосы муаровой ленты — это лента, а не просвет."""
    k, lab, st, _ = cv2.connectedComponentsWithStats((1 - np.pad(m, 1)).astype(np.uint8), connectivity=4); out = np.pad(m, 1)
    for i in range(1, k):
        if i != lab[0, 0] and st[i][3] > 1.4 * st[i][2]: out[lab == i] = 1
    return out[1:-1, 1:-1]

def main(up, commons, form, out):
    for n, name in AWARDS.items():
        im = cv2.imread(f'{up}/out/a{n}.png'); im = im[:690] if n == 46 else im; m = biggest(solid(im, 243, 9))[0]; m = slits(fill(m, 0 if n in (45, 46) else .42)); size = save(im, m, f'{out}/award/{name}.webp', height=480, q=86)
        f = f'{up}/out2/r{n}.png'
        if os.path.exists(f): im = cv2.imread(f); im = im[:, 60:] if n == 13 else im; m = fill(biggest(solid(im, 243, 9))[0], 0 if n in (45, 46) else .4); save(im, m, f'{out}/award/{name}-back.webp', height=400, q=84)
        print(name, size, flush=True)
    for src, name in PHOTOS.items():
        im = cv2.imdecode(np.fromfile(f'{commons}/{src}', np.uint8), cv2.IMREAD_UNCHANGED)
        if im.shape[2] == 4 and im[..., 3].min() < 20: m = biggest((im[..., 3] > 128).astype(np.uint8))[0]; im = im[..., :3]
        else:
            im = im[..., :3]
            if name == 'qurmetti-photo':
                h, w = im.shape[:2]; g = np.full((h, w), cv2.GC_PR_FGD, np.uint8); el = np.zeros((h, w), np.uint8); cv2.ellipse(el, (int(w * .49), int(h * .54)), (int(w * .44), int(h * .455)), 0, 0, 360, 1, -1); cv2.rectangle(el, (int(w * .40), 0), (int(w * .56), int(h * .3)), 1, -1); cv2.rectangle(el, (int(w * .43), int(h * .8)), (int(w * .6), h - 1), 1, -1); g[el == 0] = cv2.GC_BGD
                cv2.grabCut(im, g, None, np.zeros((1, 65)), np.zeros((1, 65)), 6, cv2.GC_INIT_WITH_MASK); m = biggest(np.isin(g, (1, 3)).astype(np.uint8))[0]; m = fill(cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)))
            else: m = flood(im, {'police-20': 9, 'ardager-old': 5, 'quqyq-tartibi-old': 6}.get(name, 8)); m = fill(m, .0)
        print(name, save(im, m, f'{out}/award/{name}.webp', height=520, q=86), flush=True)
    for src, name in PATCHES.items():
        im = cv2.imread(f'{up}/out2/p{src}.png'); m = biggest(solid(im, 236, 15))[0]; ys, xs = np.where(m > 0); c = np.zeros_like(m); cv2.ellipse(c, (int(xs.min() + xs.max()) // 2, int(ys.min() + ys.max()) // 2), (int(xs.max() - xs.min()) // 2 - 6, int(ys.max() - ys.min()) // 2 - 6), 0, 0, 360, 1, -1); save(im, c, f'{out}/patch/{name}.webp', height=420, q=86)
    im = cv2.imread(f'{up}/out2/p127_0.png'); save(im, fill(biggest(solid(im, 236, 15))[0]), f'{out}/patch/cockade.webp', height=360)
    im = cv2.imread(f'{up}/out2/p119_0.png'); save(im, fill(solid(im, 236, 5)), f'{out}/patch/cap-wreath.webp', width=900)
    for a, name in (('142_0', 'button-gold'), ('142_2', 'button-silver')): im = cv2.imread(f'{up}/out2/p{a}.png'); save(im, fill(biggest(solid(im, 246, 15))[0]), f'{out}/patch/{name}.webp', height=240)
    for f, kind in (('f52', 'parade'), ('f51', 'daily')):
        im = cv2.imread(f'{up}/out/{f}.png'); m, box = biggest(solid(im, 236, 15), 3); box = sorted(box, key=lambda b: b[0])
        for (x, y, w, h), name in zip(box, ('general-maior', 'general-leitenant', 'general-polkovnik')):
            one = np.zeros_like(m); one[y:y + h, x:x + w] = m[y:y + h, x:x + w]; one = fill(one); print(name, kind, save(im, one, f'{out}/rank/{name}-{kind}.webp', height=780, q=86), save(im, one, f'{out}/rank/{name}-{kind}-s.webp', height=260, q=88))
    for n in UNIFORMS:
        im = cv2.imread(f'{form}/1613_54_{n}.png'); m = fill(solid(im, 247, 3)); k, lab, st, _ = cv2.connectedComponentsWithStats(m); keep = np.isin(lab, [i for i in range(1, k) if st[i][3] > im.shape[0] * .5]).astype(np.uint8); save(im, keep, f'{out}/uniform/{n}.webp', height=680, q=84, soft=.7)
    im = cv2.imdecode(np.fromfile(f'{commons}/Logo_MVD_KZ_new.png', np.uint8), -1); write(f'{out}/ministry.webp', cv2.resize(im, (560, 560), interpolation=cv2.INTER_AREA), 90)
    im = cv2.imread(f'{commons}/Logo_MVD_KZ.jpg'); m = biggest(flood(im, 7))[0]; print('эмблема', save(im, m, f'{out}/emblem.webp', height=560, q=90))

if __name__ == '__main__': main(*sys.argv[1:5])
