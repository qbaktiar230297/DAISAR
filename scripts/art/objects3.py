# служебные предметы и обложки кодексов: blender -b -P objects3.py -- OUTDIR width samples [name,name]
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
P = lambda r, a: (r * math.cos(R(a)), r * math.sin(R(a)))
wood = lambda: mat('wood', '#5b2c17', 0, .34, bump=.10, scale=7, kind='brush', coat=.45)
def arc(r0, r1, a0, a1, n=60): return [P(r1, a0 + (a1 - a0) * i / n) for i in range(n + 1)] + [P(r0, a1 - (a1 - a0) * i / n) for i in range(n + 1)]
def cuff(loc, rot):
    g = group(loc, rot); s = steel(); d = dsteel()
    for z in (-.062, .062): plate(arc(.60, .74, -70, 172), .018, .014, s, (0, 0, z), parent=g)
    plate(arc(.60, .72, 150, 304), .020, .014, s, parent=g)
    for i in range(22): box((.030, .020, .040), (*P(.732, 214 + i * 4), 0), (0, 0, 214 + i * 4), d, .004, parent=g)
    k = group((*P(.80, -48), 0), (0, 0, -48), parent=g); plate(rrect(.40, .56, .10), .080, .022, s, parent=k); cyl(.052, .012, (.02, .10, .100), m=d, parent=k); cyl(.020, .012, (.02, .10, .110), m=black(), parent=k); box((.022, .09, .008), (.02, .05, .108), m=black(), bevel=.002, parent=k)
    for a in (-62, 172 - 12, 60): cyl(.042, .190, (*P(.67, a), -.095), m=d, parent=g)
    return g
def cuffs():
    cuff((-.98, .10, .16), (6, 0, 20)); cuff((1.02, -.10, .16), (-6, 0, 200))
    s = steel(); L = [(-.30, -.52, .10), (-.12, -.46, .10), (.07, -.36, .10), (.25, -.24, .10), (.40, -.10, .11)]
    for i, p in enumerate(L): tube([(.125 * math.cos(R(a)), .070 * math.sin(R(a)), 0) for a in range(0, 360, 15)], .024, s, True, p, (0 if i % 2 else 78, 0, 32), res=5)
    return 'sky', dict(look=(0, -.05, .08), cam=(.4, -6.6, 6.4))
def cap():
    g = group((0, .10, .30), (0, 0, -24)); g.scale = (1, 1.12, 1); c = cloth('#17294f', 'capcloth'); b = mat('capband', '#0c1730', 0, .82, bump=.35, scale=300); red = mat('piping', '#a83f2b', 0, .6)
    lathe([(.80, 0), (.83, .02), (.835, .30), (.82, .33), (.76, .33), (.76, .02)], m=b, parent=g, close=False)
    n, V, F = 120, [], []  # тулья: спереди стоит почти отвесно и выше, сзади мягко опускается
    for i in range(n):
        q = 360 * i / n; f = math.sin(R(q)); E, Z = 1.15 + .11 * f, .72 - .19 * f
        for r, z in [(.80, .315)] + [(.80 + (E - .80) * (k / 10) ** 1.25, .315 + (Z - .315) * (k / 10)) for k in range(1, 11)] + [(E * (1 - k / 12), Z + (.70 - Z) * (1 - (1 - k / 12) ** 2.2) + .055 * math.sin(math.pi * min(1, k / 12 * 1.15)) ) for k in range(1, 12)]: V.append((*P(max(r, .001), q), z))
    m1 = len(V) // n; F = [(i * m1 + j, ((i + 1) % n) * m1 + j, ((i + 1) % n) * m1 + j + 1, i * m1 + j + 1) for i in range(n) for j in range(m1 - 1)] + [tuple(i * m1 + m1 - 1 for i in range(n))]; mesh(V, F, m=c, parent=g, sm=60)
    ringp = lambda r, z, m, w, par: tube([(*P(r, a), z) for a in range(0, 360, 4)], w, m, True, parent=par)
    tube([(*P(1.152 + .11 * math.sin(R(a)), a), .72 - .19 * math.sin(R(a))) for a in range(0, 360, 4)], .019, red, True, parent=g); ringp(.836, .315, red, .013, g); ringp(.836, .020, red, .010, g)
    V, F = [], []; N, K = 48, 14
    for i in range(N + 1):
        a = 198 + 144 * i / N; w = .60 * math.sin(math.pi * i / N) ** .62
        for j in range(K + 1): v = j / K; r = .825 + v * w; x, y = P(r, a); V.append((x, y, .085 - .30 * v ** 1.35 * (w / .60) - .03 * v))
    F = [(i * (K+1) + j, (i+1) * (K+1) + j, (i+1) * (K+1) + j + 1, i * (K+1) + j + 1) for i in range(N) for j in range(K)]
    o = mesh(V, F, m=mat('visor', '#07090d', 0, .10, coat=1), parent=g, sm=180); q = o.modifiers.new('s', 'SOLIDIFY'); q.thickness = .035; q.offset = 1
    for dz in (0, .030): tube([(*P(.862, a), .135 + dz + .035 * math.sin(R((a - 200) * 180 / 140))) for a in range(200, 341, 4)], .017, gold(), parent=g)
    for a in (200, 340): lathe([(.055, 0), (.050, .022), (.030, .036), (.0001, .042)], (*P(.835, a), .155), (90, 0, a + 90), gold(), parent=g)
    e = group((0, -.930, .575), (106, 0, 0), 1.0, parent=g)
    for i in range(24): a = 15 * i; L = .235 if i % 2 == 0 else .19; mesh([(-.022, .08, 0), (.022, .08, 0), (0, L, .004), (0, .10, .030)], [(0, 1, 3), (1, 2, 3), (2, 0, 3)], (0, 0, 0), (0, 0, a), gold(), parent=e, sm=10)
    cyl(.115, .030, (0, 0, .010), m=gold(), parent=e); cyl(.092, .012, (0, 0, .034), m=mat('enamel', '#2a62b8', 0, .08, coat=1), parent=e); star(.070, .029, .028, gold(), (0, 0, .046), parent=e)
    return 'tulip', dict(look=(0, -.05, .62), cam=(0, -8.8, 2.5))
def gavel():
    w = wood(); b = brass(); lathe([(.86, 0), (.88, .03), (.86, .13), (.80, .17), (.78, .25), (.70, .29), (.0001, .29)], (.72, .10, 0), m=w); tube([(*P(.79, a), .205) for a in range(0, 360, 5)], .012, b, True, loc=(.72, .10, 0))
    h = group((.72, .10, .74), (0, 90, 22)); prof = [(.0001, -.70), (.26, -.695), (.37, -.66), (.40, -.60), (.40, -.47), (.36, -.44), (.36, -.41), (.40, -.38), (.415, -.16), (.40, -.14), (.40, .14), (.415, .16), (.40, .38), (.36, .41), (.36, .44), (.40, .47), (.40, .60), (.37, .66), (.26, .695), (.0001, .70)]; lathe(prof, m=w, parent=h, close=False); lathe([(.402, -.13), (.425, -.12), (.425, .12), (.402, .13)], m=b, parent=h, close=False)
    d = group((.72, .10, .74), (0, 0, 22)); k = group((0, 0, 0), (103, 0, -64), parent=d); lathe(curve([(.075, .32), (.085, .55), (.070, .80), (.078, 1.30), (.095, 1.80), (.110, 2.15), (.120, 2.36), (.085, 2.44), (.0001, 2.46)]), m=w, parent=k, close=False); lathe([(.092, .40), (.105, .41), (.105, .47), (.092, .48)], m=b, parent=k, close=False)
    return 'tulip', dict(look=(-.20, 0, .52), cam=(-.8, -9.2, 3.6))
def tripod():
    k = black(); s = dsteel(); top = 1.16
    for a in (-90, 30, 150): x, y = P(.92, a); tube([(*P(.07, a), top - .10), (x * .60, y * .60, top * .44)], .046, k); tube([(x * .58, y * .58, top * .46), (x, y, .05)], .034, s); lathe([(.052, 0), (.052, .06), (.036, .10)], (x, y, 0), m=rubber())
    cyl(.115, .20, (0, 0, top - .16), m=k); cyl(.040, .34, (0, 0, top), m=s); lathe([(.0001, 0), (.07, .02), (.092, .09), (.07, .16), (.0001, .18)], (0, 0, top + .28), m=s); box((.44, .16, .07), (0, 0, top + .47), m=k, bevel=.02)
    g = group((0, -.02, top + .94), (84, 0, -10)); plate(rrect(1.84, .92, .13), .034, .022, mat('phoneb', '#1a1f28', 1, .30), parent=g); plate(rrect(1.76, .84, .10), .004, .004, mat('screen', '#17376b', 0, .12, coat=1, emit=.55), (0, 0, .056), parent=g); cyl(.028, .004, (-.80, 0, .060), m=black(), parent=g)
    for x in (-.24, .24): box((.10, .10, .17), (x, -.45, -.01), m=k, bevel=.02, parent=g)
    lt = mat('bone', '#ffffff', emit=3.4); au = mat('jointl', '#ffb648', emit=3.2); J = {'h': (-.62, .10), 's': (-.40, .06), 'e': (-.32, -.12), 'w': (-.44, -.26), 'p': (-.02, .00), 'k': (.30, -.05), 'f': (.62, -.10), 't': (.60, -.24)}
    for a, b in ('hs', 'se', 'ew', 'sp', 'pk', 'kf', 'ft'): tube([(*J[a], .070), (*J[b], .070)], .011, lt, parent=g)
    for n, p in J.items(): cyl(.034 if n == 'e' else .025, .012, (*p, .066), m=au if n == 'e' else lt, parent=g)
    return 'sun', dict(look=(0, 0, 1.32), cam=(0, -10.8, 2.7))
def medkit():
    g = group((0, .05, 0), (0, 0, -18)); r = mat('kit', '#a83b28', 0, .40, bump=.12, scale=160, coat=.25); box((2.10, .86, 1.36), (0, 0, .72), m=r, bevel=.16, seg=10, parent=g); box((2.13, .89, .045), (0, 0, .96), m=mat('seam', '#5f1f14', 0, .6), bevel=.018, parent=g)
    cyl(.40, .030, (0, -.432, .56), (90, 0, 0), mat('cream', '#f4ecdf', 0, .5), parent=g)
    for w, h in ((.46, .15), (.15, .46)): box((w, .040, h), (0, -.462, .56), m=mat('cross', '#1c4b93', 0, .35), bevel=.014, parent=g)
    for x in (-.70, .70): box((.26, .07, .30), (x, -.440, .97), m=steel(), bevel=.03, parent=g); box((.16, .05, .07), (x, -.480, 1.06), m=dsteel(), bevel=.015, parent=g)
    tube([(-.42, 0, 1.38), (-.40, 0, 1.62), (-.22, 0, 1.70), (.22, 0, 1.70), (.40, 0, 1.62), (.42, 0, 1.38)], .062, rubber(), parent=g, nurbs=True)
    for x in (-.42, .42): cyl(.095, .08, (x, 0, 1.38), m=dsteel(), parent=g)
    for x in (-.82, .82): box((.22, .5, .06), (x, 0, .03), m=rubber(), bevel=.02, parent=g)
    q = group((1.62, -.30, 0), (0, 0, 24)); lathe([(.26, 0), (.27, .02), (.27, .30), (.26, .32), (.09, .32), (.08, .30), (.08, .02), (.09, 0)], m=mat('gauze', '#f2ece1', 0, .95, bump=.6, scale=90), parent=q); return 'sun', dict(look=(.12, 0, .80), cam=(.2, -9.2, 2.9))
def radio():
    g = group((-.10, .05, 0), (0, 0, 20)); k = mat('radiob', '#171b21', 0, .55, bump=.30, scale=150); box((.92, .56, 1.70), (0, 0, .86), m=k, bevel=.10, seg=8, parent=g); box((.96, .60, .62), (0, 0, .33), m=k, bevel=.09, seg=8, parent=g); lathe([(.085, 0), (.085, .10), (.066, .16), (.058, 1.02), (.040, 1.10), (.0001, 1.12)], (-.30, .08, 1.70), m=rubber(), parent=g)
    for x, r in ((.06, .095), (.32, .078)): lathe([(r, 0), (r, .13), (r * .84, .16), (.0001, .165)], (x, .06, 1.70), m=mat('knurl2', '#30363f', .4, .42, bump=.35, scale=90, kind='knurl'), parent=g); box((.012, .02, .05), (x, .06 - r * .7, 1.86), m=mat('mark', '#ffffff', emit=.8), bevel=.002, parent=g)
    f = -.283; box((.62, .03, .36), (0, f, 1.30), m=black(), bevel=.03, parent=g); box((.54, .02, .28), (0, f - .012, 1.30), m=mat('lcd2', '#e0a03a', 0, .3, emit=1.0), bevel=.01, parent=g); text('КАНАЛ 07', .085, (0, f - .025, 1.355), (90, 0, 0), inkm(), g); text('462.550', .10, (0, f - .025, 1.245), (90, 0, 0), inkm(), g)
    for i in range(7): box((.58, .03, .022), (0, f, 1.03 - i * .045), m=dsteel(), bevel=.006, parent=g)
    for r in range(3):
        for c in range(3): box((.17, .035, .10), (-.21 + c * .21, -.302, .56 - r * .15), m=mat('key', '#3a424e', 0, .5), bevel=.022, parent=g)
    box((.05, .26, .34), (-.475, -.04, 1.16), m=mat('ptt', '#d08a2c', 0, .5), bevel=.02, parent=g); cyl(.028, .02, (.36, f + .01, 1.56), (90, 0, 0), mat('led', '#5dff9b', emit=5), parent=g)
    q = group((1.20, -.42, 0), (0, 0, -10)); box((.62, .62, .26), (0, 0, .14), m=k, bevel=.07, seg=6, parent=q); lathe([(.20, 0), (.20, .012), (.0001, .012)], (0, 0, .27), m=dsteel(), parent=q); return 'sky', dict(look=(.18, 0, 1.34), cam=(.3, -10.9, 3.1))
def cover(tone, color):
    def build():
        c = mat('leather' + tone, color, 0, .46, bump=.55, scale=52, kind='leather', coat=.10); W, H = 3.0, 4.0; box((W + .2, H + .2, .10), (0, 0, 0), m=c, bevel=.02); g = gold()
        lathe([(.0001, 0)], (0, 0, 0)) if False else None
        tube([(-1.20, -2.1, .058), (-1.20, 2.1, .058)], .020, mat('groove' + tone, '#0a0d14', 0, .8)); tube([(-1.165, -2.1, .052), (-1.165, 2.1, .052)], .026, c)
        for ins, w in ((.16, .010), (.205, .0045)):
            x0, x1, y = -1.05 + ins * .45, W/2 - ins, H/2 - ins; tube([(x0, -y, .052), (x1, -y, .052), (x1, y, .052), (x0, y, .052)], w, g, True)
        for sx, sy in ((x0, -1), (x0, 1), (x1, -1), (x1, 1)): star(.060, .026, .020, g, (sx, sy * y, .052))
        return tone, None
    return build
S = {'cuffs': cuffs, 'cap': cap, 'gavel': gavel, 'tripod': tripod, 'medkit': medkit, 'radio': radio, 'cover_sky': cover('sky', '#1b3a6d'), 'cover_sun': cover('sun', '#7a4d22'), 'cover_tulip': cover('tulip', '#74301f')}
if __name__ == '__main__':
    A = sys.argv[sys.argv.index('--') + 1:]; OUT, WID, SPP = os.path.abspath(A[0]), int(A[1]), int(A[2]); os.makedirs(OUT, exist_ok=True)
    for n in (A[3].split(',') if len(A) > 3 else S):
        try:
            reset(); tone, o = S[n]()
            if o: s = studio(tone, w=WID, h=WID * 3 // 4, spp=SPP, **o)
            else:  # обложка: прямой вид без перспективы, край в край
                s = studio(tone, w=WID * 3 // 4, h=WID, spp=SPP, look=(0, 0, 0), cam=(0, -.001, 9), key=.62); s.camera.data.type = 'ORTHO'; s.camera.data.ortho_scale = 4.0; s.camera.data.dof.use_dof = False; s.camera.rotation_euler = (0, 0, 0)
            s.render.filepath = f'{OUT}/{n}.png'; bpy.ops.render.render(write_still=True); print('ГОТОВО', n, tone)
        except Exception as e: import traceback; print('СБОЙ', n, e); traceback.print_exc()
