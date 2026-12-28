# second set: emblem on leather, id wallet, loupe, sealed envelope, star
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from objects import *
def emblem(parent, s=1, z=0):
    g = group((0, 0, z), (0, 0, 0), s, parent); GO = gold(); NA = mat('enamel', '#1c3f86', 0, .22, coat=1); BL = mat('enamel2', '#3f74cf', 0, .2, coat=1)
    def outline(k=1, n=40):
        P = []
        for a, b, c, d in (((0, 1.22), (.34, 1.05), (.66, .98), (1, 1)), ((1, 1), (1.06, .1), (.86, -.74), (0, -1.36)), ((0, -1.36), (-.86, -.74), (-1.06, .1), (-1, 1)), ((-1, 1), (-.66, .98), (-.34, 1.05), (0, 1.22))):
            P += [tuple((1-t)**3*a[j] + 3*(1-t)**2*t*b[j] + 3*(1-t)*t*t*c[j] + t**3*d[j] for j in (0, 1)) for t in [i/n for i in range(n)]]
        return [(x*k, y*k + (1-k) * -.05) for x, y in P]
    plate(outline(1), .10, .05, GO, parent=g); plate(outline(.86), .02, .02, NA, (0, 0, .135), parent=g)
    for k, r, zz in ((.955, .052, .15), (.845, .018, .165)): tube([(x, y, 0) for x, y in outline(k)], r, GO, True, (0, 0, zz), parent=g)
    for i in range(40):
        a = 2*math.pi*i/40; r0, r1, w = .38, .66 if i % 2 == 0 else .56, .017; d = (math.sin(a), math.cos(a)); q = (d[1]*w, -d[0]*w); plate([(d[0]*r0+q[0]*.5, d[1]*r0+q[1]*.5), (d[0]*r1+q[0], d[1]*r1+q[1]), (d[0]*(r1+.035), d[1]*(r1+.035)), (d[0]*r1-q[0], d[1]*r1-q[1]), (d[0]*r0-q[0]*.5, d[1]*r0-q[1]*.5)], .006, .006, GO, (0, 0, .17), parent=g, seg=2)
    cyl(.36, .03, (0, 0, .17), m=BL, parent=g); tube([(.36*math.cos(R(a)), .36*math.sin(R(a)), 0) for a in range(0, 360, 6)], .02, GO, True, (0, 0, .2), parent=g); star(.32, .126, .085, GO, (0, 0, .205), parent=g); return g
def badge():
    g = group((0, .1, 1.06), (74, 0, 10)); plate(rrect(2.0, 2.5, .22), .05, .03, navy(), parent=g); tube([(x, y, 0) for x, y in rrect(1.86, 2.36, .17)], .008, mat('stitch2', '#c9a25a', 0, .8), True, (0, 0, .082), parent=g); emblem(g, .74, .12).location.y = .04; return 'tulip', dict(look=(0, 0, 1.08), cam=(0, -8.8, 2.3))
def idcard():
    g = group((0, 0, .10), (0, 0, 9)); lt = brown()
    for s in (-1, 1): plate(rrect(1.36, 1.9, .10), .05, .025, lt, (s * .70, 0, 0), (0, s * -4, 0), parent=g); tube([(x, y, 0) for x, y in rrect(1.24, 1.78, .08)], .007, mat('stitch2', '#c9a25a', 0, .8), True, (s * .70, 0, .078), (0, s * -4, 0), parent=g)
    emblem(g, .50, .12).location.x = -.70; c = group((.70, 0, .086), (0, -4, 0), parent=g); plate(rrect(1.06, 1.56, .06), .008, .003, paper(), parent=c); plate(rrect(.44, .56, .02), .002, 0, mat('pho', '#8fa6cb', 0, .6), (-.22, .38, .012), parent=c); cyl(.09, .003, (-.22, .46, .013), m=mat('fig', '#1c3f86', 0, .6), b=.0005, parent=c); lathe([(.0001, 0), (.17, 0)], (-.22, .24, .0145), m=mat('fig', '#1c3f86', 0, .6), parent=c, close=False)
    for i, w in enumerate((.34, .28, .34)): box((w, .035, .003), (.26 - (.34 - w)/2, .56 - i * .16, .012), m=inkm() if not i else grey(), bevel=.001, parent=c)
    for i, w in enumerate((.84, .84, .6)): box((w, .03, .003), (-(.84 - w)/2, -.12 - i * .15, .012), m=grey(), bevel=.001, parent=c)
    cyl(.13, .006, (.26, -.56, .010), m=gold(), b=.002, parent=c); star(.09, .036, .02, gold(), (.26, -.56, .017), parent=c); return 'sky', dict(cam=(.7, -7.0, 6.2), look=(.02, 0, .04))
def loupe():
    box((2.2, 1.5, .02), (-.35, .25, .012), (0, 0, 12), paper(), .003); g0 = group((-.35, .25, .024), (0, 0, 12)); [box((1.7 - (i % 3) * .3, .035, .004), (-((i % 3) * .3)/2, .55 - i * .17, 0), m=inkm() if i == 0 else grey(), bevel=.001, parent=g0) for i in range(7)]
    g = group((.12, -.05, .30), (14, 0, 38)); lathe([(.62, -.05), (.70, -.05), (.72, 0), (.70, .05), (.62, .05)], m=brass(), parent=g, close=False); lathe(curve([(.0001, -.07), (.3, -.055), (.62, 0)]) + curve([(.62, 0), (.3, .055), (.0001, .07)]), m=glass(), parent=g, close=False); cyl(.075, .22, (0, -.70, 0), (90, 0, 0), brass(), parent=g); lathe(curve([(.07, 0), (.105, .15), (.12, .5), (.10, .85), (.115, 1.02), (.0001, 1.08)]), (0, -.90, 0), (90, 0, 0), mat('wood', '#3a1d10', 0, .3, coat=.8, bump=.1, scale=9), parent=g); return 'sky', dict(cam=(.3, -7.4, 5.4), look=(-.02, -.22, .1))
def mail():
    g = group((0, .1, .86), (62, 0, -9)); box((2.4, 1.6, .06), m=mat('kraft', '#efe6d4', 0, .85, bump=.12, scale=170), bevel=.02, parent=g); f = mat('kraft2', '#e6dac3', 0, .85, bump=.12, scale=170); mesh([(-1.19, .79, .034), (1.19, .79, .034), (0, -.22, .062), (-1.19, .79, .028), (1.19, .79, .028), (0, -.22, .056)], [(0, 2, 1), (3, 4, 5), (0, 1, 4, 3), (1, 2, 5, 4), (2, 0, 3, 5)], m=f, parent=g, sm=1); [tube([(s*1.17, -.77, .034), (0, .06, .034)], .004, mat('fold', '#cbbd9f', 0, .9), parent=g) for s in (-1, 1)]
    w = mat('wax', '#9c2f20', 0, .32, coat=.6, bump=.12, scale=9); P = [((.27 + .018*math.sin(5*t) + .012*math.sin(9*t + 1))*math.cos(t), (.27 + .018*math.sin(5*t) + .012*math.sin(9*t + 1))*math.sin(t)) for t in [2*math.pi*i/72 for i in range(72)]]; plate(P, .02, .03, w, (0, -.16, .09), parent=g); tube([(.19*math.cos(R(a)), .19*math.sin(R(a)), 0) for a in range(0, 360, 10)], .012, w, True, (0, -.16, .138), parent=g); star(.13, .052, .035, w, (0, -.16, .13), parent=g); return 'tulip', dict(look=(0, 0, .84), cam=(0, -8.4, 2.6))
def starobj():
    box((1.1, .7, .22), (0, 0, .11), m=mat('marble', '#14213f', 0, .2, coat=1, bump=.03, scale=5), bevel=.03); cyl(.07, .62, (0, 0, .22), m=brass()); g = group((0, 0, 1.40), (90, 0, 16)); star(1.0, .40, .24, brass(), (0, 0, .01), parent=g); star(1.0, .40, .24, brass(), (0, 0, -.01), (0, 180, 0), parent=g); return 'sky', dict(look=(0, 0, 1.18), cam=(0, -9.4, 2.4))
S2 = {'badge': badge, 'idcard': idcard, 'loupe': loupe, 'mail': mail, 'star': starobj}
if __name__ == '__main__':
    A = sys.argv[sys.argv.index('--') + 1:]; OUT, WID, SPP = os.path.abspath(A[0]), int(A[1]), int(A[2]); os.makedirs(OUT, exist_ok=True)
    for n in (A[3].split(',') if len(A) > 3 else S2):
        try: reset(); tone, o = S2[n](); s = studio(tone, w=WID, h=WID * 3 // 4, spp=SPP, **o); s.render.filepath = f'{OUT}/{n}.png'; bpy.ops.render.render(write_still=True); print('ГОТОВО', n, tone)
        except Exception as e: import traceback; print('СБОЙ', n, e); traceback.print_exc()
