# blender -b -P objects.py -- OUTDIR width samples name,name…
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
random.seed(4)
def pen(loc, rot, parent=None, m=None):
    g = group(loc, rot, parent=parent); cyl(.042, .95, m=m or navy(), parent=g); lathe([(.042, 0), (.046, .02), (.046, .07), (.042, .09)], (0, 0, .46), m=gold(), parent=g); lathe([(.042, 0), (.03, -.10), (.010, -.17), (.006, -.21)], m=gold(), parent=g); cyl(.034, .05, (0, 0, .95), m=gold(), parent=g); box((.016, .02, .34), (0, -.056, .74), m=gold(), bevel=.006, parent=g); return g
def sheet(w, h, parent, z=0, lines=7, x0=-.5, check=0):
    box((w, h, .012), (0, 0, z), m=paper(), bevel=.002, parent=parent); top = h/2 - .22
    for i in range(lines):
        y = top - i * (h - .42) / max(lines - 1, 1); L = w * (.62 if i % 3 else .5); box((L, .034, .004), (x0 * w * .0 + (.06 if check else -.02) - (w * .72 - L) / 2 + (.06 if check else 0), y, z + .008), m=grey(), bevel=.001, parent=parent)
        if check:
            box((.13, .13, .006), (-w/2 + .2, y, z + .008), m=inkm() if i < check else grey(), bevel=.012, parent=parent)
            if i < check: tube([(-.036, 0, 0), (-.008, -.03, 0), (.044, .036, 0)], .011, gold(), loc=(-w/2 + .2, y, z + .016), parent=parent)
def dumbbell():
    for i, (loc, rz) in enumerate((((-.28, .45, .36), 24), ((.36, -.5, .36), 14))):
        g = group(loc, (0, 90, rz)); hexa = [(.42*math.cos(R(60*k + 30)), .42*math.sin(R(60*k + 30))) for k in range(6)]
        for s in (-1, 1): plate(hexa, .17, .05, rubber(), (0, 0, s*.62), parent=g); cyl(.20, .05, (0, 0, s*.62 + (.205 if s > 0 else -.255)), m=steel(), b=.012, parent=g); cyl(.15, .10, (0, 0, s*.44 - .05), m=steel(), parent=g)
        lathe([(.098, -.40), (.104, -.3), (.122, 0), (.104, .3), (.098, .40)], m=mat('knurl', '#b9bfc8', 1, .3, bump=.22, scale=150, kind='knurl'), parent=g)
    return 'sun', dict(look=(0, 0, .42), cam=(0, -8.6, 3.0))
def folder():
    for i, (rz, dx) in enumerate(((-9, -.05), (5, .06), (-2, 0))):
        g = group((dx, 0, .07 + i * .155), (0, 0, rz)); box((2.3, 1.62, .11), m=(brown(), mat('brickL', '#6e2f24', 0, .47, bump=.35, scale=36, kind='leather', coat=.12), navy())[i], bevel=.03, parent=g); box((2.22, 1.54, .05), (.05, -.03, 0), m=paper(), bevel=.004, parent=g)
        for sx in (-1, 1):
            for sy in (-1, 1): plate([(0, 0), (.24, 0), (0, .24)], .062, .006, gold(), (sx * 1.155, sy * .815, 0), (0, 0, {(-1, -1): 0, (1, -1): 90, (1, 1): 180, (-1, 1): 270}[(sx, sy)]), parent=g)
    box((.05, 1.66, .02), (.72, 0, .44), (0, 0, -2), black(), .008); star(.17, .068, .05, gold(), (-.1, .06, .438)); pen((.25, -.62, .49), (0, 90, 22)); return 'sky', dict(cam=(1.2, -7.6, 5.4), look=(0, 0, .2))
def tasks():
    g = group((-.12, .12, .72), (58, 0, 12)); box((1.62, 2.16, .07), m=navy(), bevel=.03, parent=g); sheet(1.42, 1.86, g, .045, 6, check=4); box((.62, .2, .08), (0, 1.0, .07), m=steel(), bevel=.03, parent=g); cyl(.05, .5, (-.25, 1.06, .1), (0, 90, 0), steel(), parent=g); box((.34, .1, .05), (0, 1.12, .1), m=steel(), bevel=.02, parent=g)
    pen((1.22, -.5, .06), (0, 90, 118)); return 'sky', dict(look=(.1, 0, .72))
def calendar():
    g = group((0, .1, 0)); H = 1.72; box((2.2, .05, H), (0, -.34, H/2 - .03), (-14, 0, 0), navy(), .02, parent=g); box((2.2, .05, H), (0, .34, H/2 - .03), (14, 0, 0), navy(), .02, parent=g); box((2.2, .8, .05), (0, 0, .03), m=navy(), parent=g)
    p = group((0, -.385, H/2 + .0), (76, 0, 0), parent=g); box((2.04, 1.5, .03), (0, -.02, 0), m=paper(), bevel=.004, parent=p); box((2.04, .27, .012), (0, .6, .018), m=brick(), bevel=.003, parent=p)
    for i in range(7): cyl(.028, .014, (-.84 + i * .28, .60, .024), m=paper(), parent=p)
    for d in range(1, 32):
        c = (d + 1) % 7; r = (d + 1) // 7; x, y = -.84 + c * .28, .30 - r * .225
        if d == 16: cyl(.115, .002, (x, y, .0155), m=ochre(), b=.0005, parent=p)
        text(str(d), .135, (x, y, .0175), m=inkm() if c < 5 else brick(), parent=p)
    for i in range(15): tube([(0, .11*math.cos(R(a)), .11*math.sin(R(a))) for a in range(0, 360, 20)], .014, steel(), True, (-.94 + i * .134, 0, H - .06), parent=g)
    return 'sun', dict(look=(0, 0, .86), cam=(1.6, -9, 2.6))
def certificate():
    g = group((-.25, .1, .74), (60, 0, 8)); box((2.0, 1.46, .02), m=paper(), bevel=.004, parent=g); tube([(-.92, -.65, 0), (.92, -.65, 0), (.92, .65, 0), (-.92, .65, 0)], .010, gold(), True, (0, 0, .014), parent=g); tube([(-.87, -.60, 0), (.87, -.60, 0), (.87, .60, 0), (-.87, .60, 0)], .004, gold(), True, (0, 0, .014), parent=g); star(.13, .05, .03, gold(), (0, .40, .012), parent=g)
    for i, (w, y) in enumerate(((1.0, .16), (1.24, .02), (1.24, -.1), (.8, -.22))): box((w, .035 if i else .06, .004), (0, y, .013), m=inkm() if not i else grey(), bevel=.001, parent=g)
    P = [((.19 if k % 2 else .165) * math.cos(math.pi * k / 18), (.19 if k % 2 else .165) * math.sin(math.pi * k / 18)) for k in range(36)]; plate([(-.05, 0), (.05, 0), (.11, -.42), (.03, -.34), (-.04, -.44)], .004, .002, brick(), (.62, -.38, .016), (0, 0, 14), parent=g); plate(P, .012, .008, gold(), (.62, -.36, .03), parent=g); star(.09, .036, .024, gold(), (.62, -.36, .05), parent=g)
    s = group((1.28, -.42, 0)); cyl(.30, .10, m=brass(), parent=s); lathe([(.27, .10), (.13, .18)] + curve([(.10, .24), (.085, .32), (.085, .44), (.15, .56), (.19, .74), (.17, .92), (.10, 1.02), (.0001, 1.05)]), m=mat('wood', '#3a1d10', 0, .3, coat=.8, bump=.1, scale=9), parent=s); return 'tulip', dict(look=(.18, 0, .72))
def chart():
    box((3.0, 1.0, .12), (0, 0, .06), m=black(), bevel=.03)
    for i, h in enumerate((.5, .82, .7, 1.2, 1.72)): box((.40, .40, h), (-1.12 + i * .56, 0, .12 + h/2), m=mat('brassB', '#d6a046', 1, .3, bump=.12, scale=5, kind='brush') if i in (1, 4) else (mat('lacq', '#17305f', 0, .24, coat=1) if i % 2 == 0 else mat('steelB', '#c4cad3', 1, .3, bump=.12, scale=5, kind='brush')), bevel=.018)
    return 'tulip', dict(look=(0, 0, .9), cam=(2.4, -9, 3.2))
def test():
    g = group((-.15, 0, .03), (0, 0, 9)); box((1.8, 2.3, .02), m=paper(), bevel=.003, parent=g); box((.7, .07, .004), (-.42, .98, .012), m=inkm(), bevel=.001, parent=g)
    for r in range(9):
        y = .74 - r * .2; text(str(r + 1), .1, (-.72, y, .014), m=inkm(), parent=g); f = (1, 3, 0, 2, 1, 0, 3, 2, 1)[r]
        for c in range(4):
            tube([(.062*math.cos(R(a)), .062*math.sin(R(a)), 0) for a in range(0, 360, 15)], .006, inkm(), True, (-.42 + c * .24, y, .013), parent=g)
            if c == f and r < 7: cyl(.055, .004, (-.42 + c * .24, y, .012), m=inkm(), parent=g)
        box((.42, .025, .003), (.62, y, .012), m=grey(), bevel=.001, parent=g)
    p = group((.95, -.62, .1), (0, 90, 124)); hx = [(.075*math.cos(R(60*k)), .075*math.sin(R(60*k))) for k in range(6)]; plate(hx, .72, .006, mat('pencil', '#d08a25', 0, .3, coat=.8), parent=p); lathe([(.074, .72), (.02, .94)], m=mat('woodL', '#d9b07c', 0, .7), parent=p, close=False); lathe([(.02, .94), (.002, 1.0)], m=inkm(), parent=p, close=False); cyl(.078, .1, (0, 0, -.83), m=brass(), parent=p); cyl(.072, .12, (0, 0, -.94), m=brick(), parent=p); box((.42, .24, .16), (1.18, .72, .08), (0, 0, -18), mat('eraser', '#e8e4da', 0, .8), .04); return 'sky', dict(cam=(.9, -6.4, 6.6), look=(.12, 0, .05))
def target():
    g = group((0, .1, 1.12), (82, 0, 14)); box((2.1, 2.1, .03), (0, 0, -.02), m=paper(), bevel=.004, parent=g)
    for i, (r, m) in enumerate(((.98, paper()), (.86, paper()), (.74, paper()), (.62, inkm()), (.50, inkm()), (.38, inkm()), (.26, brick()), (.13, brick()))):
        cyl(r, .004, (0, 0, i * .0035), m=m, b=.0005, parent=g); tube([(r*math.cos(R(a)), r*math.sin(R(a)), 0) for a in range(0, 360, 5)], .0035, inkm() if i < 3 else paper(), True, (0, 0, i * .0035 + .005), parent=g)
    hole = mat('hole', '#07080a', 0, .9)
    for x, y in ((.05, .06), (-.09, .02), (.03, -.10), (.17, -.03), (-.03, .19), (-.28, -.14)): cyl(.034, .003, (x, y, .034), m=hole, b=.0005, parent=g); tube([(.037*math.cos(R(a)), .037*math.sin(R(a)), 0) for a in range(0, 360, 30)], .006, paper(), True, (x, y, .036), parent=g)
    for sx in (-1, 1): box((.09, .09, 2.2), (sx * .82, .34 + sx * .2, 1.0), m=mat('woodL', '#b98a55', 0, .6, bump=.1, scale=8), bevel=.01)
    return 'sun', dict(look=(0, 0, 1.06), cam=(0, -9.6, 1.9))
def course():
    B = ((2.1, 1.5, .34, '#17305f', 4), (1.95, 1.42, .27, '#c98f35', -7), (2.0, 1.36, .3, '#7d352a', 6), (1.72, 1.22, .22, '#e9e2d3', -11)); z = 0
    for i, (w, d, h, c, rz) in enumerate(B):
        g = group((0, 0, z + h/2), (0, 0, rz)); cv = mat(f'cov{i}', c, 0, .62, bump=.22, scale=240)
        for s in (-1, 1): box((w, d, .035), (0, 0, s * (h/2 - .018)), m=cv, bevel=.012, parent=g)
        box((w - .1, d - .1, h - .07), (0, .02, 0), m=mat('pages', '#efe7d6', 0, .85, bump=.5, scale=5, kind='brush'), bevel=.004, parent=g); box((w, .045, h), (0, -d/2 + .02, 0), m=cv, bevel=.018, parent=g)
        for x in (-.62, .62): box((.03, .01, h * .8), (x, -d/2 - .003, 0), m=gold(), bevel=.002, parent=g)
        box((.62, .01, .05), (0, -d/2 - .003, .02), m=gold(), bevel=.002, parent=g); z += h
    g = group((-.05, -.05, z + .13), (0, 0, -20)); fr = black()
    for s in (-1, 1): tube([(s * .33 + .235*math.cos(R(a)), 0, .185*math.sin(R(a))) for a in range(0, 360, 12)], .020, fr, True, parent=g, rot=(0, 0, 0)); tube([(s * .56, 0, .06), (s * .60, .5, .05), (s * .58, .82, -.08)], .016, fr, parent=g, nurbs=True); lathe([(.23, 0), (.0001, .012)], (s * .33, 0, 0), (90, 0, 0), glass(), parent=g)
    tube([(-.11, 0, .06), (0, -.01, .10), (.11, 0, .06)], .018, fr, parent=g, nurbs=True); return 'sun', dict(look=(0, 0, .72), cam=(1.4, -8.8, 3.6))
def law():
    b = brass(); lathe([(.62, 0), (.62, .07), (.52, .13), (.30, .18), (.13, .28), (.075, .5), (.06, 1.0), (.085, 1.2), (.06, 1.4), (.05, 2.1), (.10, 2.2), (.05, 2.32), (.03, 2.44), (.0001, 2.47)], (-.25, .25, 0), m=b); tube([(-1.02, 0, .08), (-.6, 0, .02), (0, 0, .06), (.6, 0, -.02), (1.02, 0, -.08)], .038, b, loc=(-.25, .25, 2.14), nurbs=True, taper=[.6, .9, 1.4, .9, .6])
    for s, dz in ((-1, .06), (1, -.06)):
        x = -.25 + s * 1.0; top = 2.14 + dz * 1.3; lathe([(.0001, -.13), (.2, -.11), (.36, -.05), (.44, .03), (.455, .035), (.37, -.03), (.2, -.085), (.0001, -.10)], (x, .25, top - 1.05), m=b, close=False)
        for a in (90, 210, 330): tube([(0, 0, 0), (.44*math.cos(R(a)), .44*math.sin(R(a)), -1.02)], .008, b, loc=(x, .25, top))
        lathe([(.0001, .04), (.03, .02), (.03, -.02), (.0001, -.04)], (x, .25, top), m=b)
    for i, (h, c, rz) in enumerate(((.36, '#17305f', -8), (.30, '#6b2c22', 5))):
        g = group((1.42, -.35, .18 + i * .33), (0, 0, rz)); cv = mat(f'law{i}', c, 0, .5, bump=.3, scale=38, kind='leather', coat=.1)
        for s in (-1, 1): box((1.28, .96, .04), (0, 0, s * (h/2 - .02)), m=cv, bevel=.012, parent=g)
        box((1.2, .88, h - .07), (0, .02, 0), m=mat('pages', '#efe7d6', 0, .85, bump=.5, scale=5, kind='brush'), bevel=.004, parent=g); box((1.28, .05, h), (0, -.46, 0), m=cv, bevel=.018, parent=g); box((.7, .01, .045), (0, -.487, .02), m=gold(), bevel=.002, parent=g)
    return 'tulip', dict(look=(.22, 0, 1.18), cam=(0, -10.6, 3.0))
def question():
    cyl(.92, .16, m=mat('wood', '#3a1d10', 0, .3, coat=.8, bump=.1, scale=9), b=.05); lathe(curve([(.80, .20), (.80, .25), (.76, .40), (.64, .58), (.44, .72), (.20, .79), (.0001, .80)]), m=brass()); lathe([(.80, .20), (.72, .20)], m=brass(), close=False); cyl(.05, .1, (0, 0, .80), m=steel()); lathe([(.12, .90), (.135, .93), (.10, .98), (.0001, 1.0)], m=brass()); return 'tulip', dict(look=(0, 0, .5), cam=(0, -7.0, 2.6))
def briefcase():
    m = brown(); box((2.5, .66, 1.6), (0, 0, .84), m=m, bevel=.09, seg=8); box((2.42, .1, .92), (0, -.36, 1.13), m=m, bevel=.045, seg=6); box((2.36, .03, .02), (0, -.42, .72), m=mat('stitch', '#b98a55', 0, .8), bevel=.004)
    for x in (-.72, .72): box((.2, .08, .34), (x, -.41, .70), m=m, bevel=.03); box((.17, .06, .12), (x, -.46, .60), m=gold(), bevel=.02); cyl(.022, .02, (x, -.49, .60), (90, 0, 0), black()); cyl(.06, .05, (x * .62, 0, 1.62), m=gold())
    tube([(-.44, 0, 1.64), (-.44, 0, 1.92), (-.25, 0, 2.02), (.25, 0, 2.02), (.44, 0, 1.92), (.44, 0, 1.64)], .062, m, nurbs=True); box((2.0, .04, .02), (0, -.415, 1.5), m=mat('stitch', '#b98a55', 0, .8), bevel=.004); return 'sun', dict(look=(0, 0, .98), cam=(2.6, -9.4, 2.6))
def chat():
    g = group((0, .1, 1.08), (74, 0, 16)); plate(rrect(1.12, 2.24, .19), .042, .02, mat('frame', '#2b3340', 1, .3), parent=g); plate(rrect(1.07, 2.19, .165), .004, .002, black(), (0, 0, .062), parent=g); plate(rrect(1.01, 2.13, .14), .001, 0, mat('scr', '#dfe7f4', 0, .4, emit=.55), (0, 0, .0705), parent=g)
    for w, y, s, c, n in ((.62, .62, -1, '#ffffff', 'b1'), (.5, .34, 1, '#2456a8', 'b2'), (.70, .04, -1, '#ffffff', 'b1'), (.46, -.26, 1, '#2456a8', 'b2'), (.58, -.54, 1, '#2456a8', 'b2')):
        plate(rrect(w, .21, .09), .001, 0, mat(n, c, 0, .4, emit=.8), (s * (.45 - w/2), y, .0725), parent=g); box((w * .66, .026, .001), (s * (.45 - w/2), y, .0745), m=mat('l1', '#9fb0cc', emit=.5) if s < 0 else mat('l2', '#cfe0ff', emit=.6), bevel=0, parent=g)
    plate(rrect(.9, .16, .08), .001, 0, mat('b1', '#ffffff', emit=.8), (0, -.90, .0725), parent=g); cyl(.05, .001, (0, .97, .0725), m=black(), b=.0002, parent=g); box((1.2, .8, .34), (.1, .45, .17), (0, 0, 16), mat('block', '#c08a3e', 0, .6), .03); return 'sky', dict(look=(0, 0, 1.02), cam=(0, -9.2, 2.3))
def bell():
    b = brass(); lathe(curve([(.86, 0), (.90, .05), (.84, .15), (.68, .42), (.58, .78), (.54, 1.10), (.46, 1.32), (.28, 1.44), (.12, 1.48)]) + [(.12, 1.58), (.0001, 1.58)], (0, 0, .50), m=b); lathe([(.86, 0), (.76, .06), (.60, .42), (.48, 1.1)], (0, 0, .50), m=b, close=False); lathe([(.0001, -.14), (.10, -.10), (.14, 0), (.10, .10), (.03, .14), (.03, .7)], (0, 0, .46), m=dsteel())
    tube([(.14*math.cos(R(a)), 0, .14*math.sin(R(a))) for a in range(0, 360, 15)], .035, b, True, (0, 0, 2.16)); tube([(0, .02, 2.20), (0, .02, 2.8), (.02, .0, 3.6)], .045, mat('rope', '#17305f', 0, .8, bump=.8, scale=40), nurbs=True)
    for z in (.60, .72): tube([(.835*math.cos(R(a)), .835*math.sin(R(a)), 0) for a in range(0, 360, 6)], .012, b, True, (0, 0, z)); 
    return 'sun', dict(look=(0, 0, 1.24), cam=(0, -9.2, 1.9))
def megaphone():
    for x, y, rz, rx, h in ((-.5, .2, 14, -24, 1.3), (.35, -.1, -8, -22, 1.42), (1.05, .35, -24, -26, 1.2)):
        cyl(.30, .05, (x, y, 0), m=dsteel(), b=.02); cyl(.024, h, (x, y, .04), m=dsteel()); g = group((x, y, h), (rx + 90, 0, rz)); lathe([(.052, -.5), (.062, -.45), (.085, .1), (.10, .22)], m=black(), parent=g); lathe([(.10, .22), (.15, .26), (.165, .30), (.165, .34)], m=steel(), parent=g); lathe(curve([(.165, .34), (.19, .42), (.175, .54), (.10, .63), (.0001, .66)]), m=mat('mesh', '#8d95a1', 1, .40, bump=.55, scale=95, kind='knurl'), parent=g); tube([(.0, 0, -.5), (.02, -.02, -.8), (.1, -.5, -1.0)], .018, black(), parent=g, nurbs=True); box((.03, .02, .1), (0, -.07, -.1), m=mat('sw', '#c9ced6', 1, .3), bevel=.006, parent=g)
    return 'tulip', dict(look=(.25, 0, 1.12), cam=(0, -8.8, 2.2))
def equip():
    m = mat('case', '#2a3138', 0, .55, bump=.2, scale=120); g = group((-.35, .3, 0), (0, 0, 10)); box((2.3, 1.1, 1.36), (0, 0, .70), m=m, bevel=.09, seg=6, parent=g); box((2.34, 1.14, .05), (0, 0, .92), m=black(), bevel=.02, parent=g)
    for x in (-.86, -.43, 0, .43, .86): box((.12, 1.18, 1.22), (x, 0, .69), m=m, bevel=.03, parent=g)
    for x in (-.65, .65): box((.24, .08, .30), (x, -.60, .92), m=steel(), bevel=.03, parent=g)
    tube([(-.36, -.60, .60), (-.36, -.74, .58), (.36, -.74, .58), (.36, -.60, .60)], .05, rubber(), parent=g, nurbs=False)
    w = group((1.28, -.52, 0), (0, 0, -14)); box((.42, .26, .98), (0, 0, .50), m=black(), bevel=.05, seg=6, parent=w); cyl(.038, .72, (-.12, .04, .98), m=rubber(), parent=w); cyl(.055, .10, (.10, .03, .98), m=dsteel(), parent=w); box((.28, .02, .17), (0, -.135, .77), m=mat('lcd', '#e0a03a', 0, .4, emit=.9), bevel=.008, parent=w); [box((.27, .015, .016), (0, -.133, .56 - i * .04), m=dsteel(), bevel=.003, parent=w) for i in range(6)]; [box((.07, .02, .045), (-.09 + c * .09, -.135, .26 - r * .07), m=dsteel(), bevel=.008, parent=w) for r in range(3) for c in range(3)]; return 'sun', dict(look=(.1, 0, .72), cam=(.8, -9.2, 3.2))
def heart():
    g = group((0, .1, 1.02), (78, 0, 20)); st = mat('strap', '#17305f', 0, .6, bump=.12, scale=90); plate(rrect(.98, 1.16, .26), .10, .045, steel(), parent=g); plate(rrect(.92, 1.10, .23), .012, .01, black(), (0, 0, .135), parent=g); cyl(.07, .09, (.53, .2, .02), (0, 90, 0), steel(), parent=g)
    for s in (-1, 1): plate(rrect(.74, .92, .12), .035, .02, st, (0, s * .92, -.10), (s * -26, 0, 0), parent=g)
    e = mat('ecg', '#ff7a5c', 0, .4, emit=5); tube([(-.40, 0, 0), (-.22, 0, 0), (-.16, .05, 0), (-.11, -.05, 0), (-.05, .24, 0), (.02, -.17, 0), (.08, .03, 0), (.16, 0, 0), (.22, .06, 0), (.27, 0, 0), (.40, 0, 0)], .010, e, loc=(0, -.16, .168), parent=g); text('62', .36, (-.12, .24, .166), m=mat('w', '#ffffff', emit=2.2), parent=g); text('уд/мин', .10, (.25, .20, .166), m=mat('w2', '#c9d6ee', emit=1.4), parent=g, bold=False); return 'tulip', dict(look=(0, 0, 1.0), cam=(0, -8.4, 2.2))
def gear():
    def G(n, r, m, loc, rot, a0=0):
        P = []
        for i in range(n):
            for da, k in ((-.30, r - .13), (-.17, r), (.17, r), (.30, r - .13)): a = 2*math.pi*(i + da)/n + a0; P.append((k*math.cos(a), k*math.sin(a)))
        g = group(loc, rot); hs = [ring(.16, 48)] + [ring(r * .17, 40, (r * .53*math.cos(R(60*k)), r * .53*math.sin(R(60*k)))) for k in range(6)]; plate(P, .11, .014, m, parent=g, holes=hs); lathe([(.17, -.17), (.27, -.17), (.27, .17), (.17, .17)], m=m, parent=g, close=False); return g
    G(22, .98, brass(), (-.52, .0, 1.06), (80, 0, 10)); G(15, .68, steel(), (.98, -.16, .82), (80, 0, 10), .1); G(11, .48, dsteel(), (.55, .10, 1.82), (80, 0, 10), .2); return 'sky', dict(look=(.12, 0, 1.12), cam=(0, -9.2, 2.2))
def key():
    b = brass(); g = group((-.1, 0, .10), (0, 0, 24)); tube([(.36*math.cos(R(a)) - .95, .36*math.sin(R(a)), 0) for a in range(0, 360, 8)], .075, b, True, parent=g); tube([(-.60, 0, 0), (1.15, 0, 0)], .07, b, parent=g); [lathe([(.075, -.05), (.12, -.03), (.12, .03), (.075, .05)], (x, 0, 0), (0, 90, 0), b, parent=g) for x in (-.50, -.36, .55)]
    for x, h in ((.78, .30), (.92, .38), (1.06, .26)): box((.09, h, .09), (x, -h/2 - .03, 0), m=b, bevel=.012, parent=g)
    tube([(.20*math.cos(R(a)) - 1.46, .20*math.sin(R(a)) - .12, .03) for a in range(0, 360, 12)], .02, steel(), True, parent=g); plate(rrect(.62, .98, .16), .04, .02, navy(), (-1.68, -.72, 0), (0, 0, -18), parent=g); star(.17, .068, .05, gold(), (-1.68, -.76, .06), (0, 0, -18), parent=g); return 'sun', dict(cam=(.4, -6.6, 6.4), look=(-.18, -.05, .05))
def lock():
    g = group((0, 0, .86), (78, 0, -16)); plate(rrect(1.5, 1.3, .22), .22, .07, mat('brassB', '#d6a046', 1, .3, bump=.12, scale=5, kind='brush'), (0, -.12, 0), parent=g); tube([(-.46, .42, 0), (-.46, .98, 0), (-.30, 1.30, 0), (0, 1.42, 0), (.30, 1.30, 0), (.46, .98, 0), (.46, .42, 0)], .115, steel(), parent=g, nurbs=True); cyl(.20, .03, (0, -.10, .285), m=dsteel(), parent=g); cyl(.052, .01, (0, -.07, .312), m=black(), parent=g); box((.045, .16, .01), (0, -.16, .317), m=black(), bevel=.003, parent=g); return 'sky', dict(look=(0, 0, 1.12), cam=(0, -8.8, 2.4))
def camera():
    g = group((0, 0, .98), (90, 0, 24)); bk = mat('lens', '#14171c', 0, .42, bump=.05, scale=200); lathe([(.80, -.9), (.80, -.5), (.86, -.45), (.86, .05), (.92, .12), (.92, .62), (.96, .66), (.96, .80), (.90, .82), (.84, .60), (.80, .58)], m=bk, parent=g, close=False)
    for z0, z1, r in ((-.36, -.04, .872), (.22, .52, .932)): lathe([(r, z0), (r + .012, z0 + .01), (r + .012, z1 - .01), (r, z1)], m=mat('grip', '#0c0e11', 0, .7, bump=1, scale=30, kind='brush'), parent=g, close=False)
    tube([(.90*math.cos(R(a)), .90*math.sin(R(a)), .80) for a in range(0, 360, 5)], .012, brick(), True, parent=g); lathe([(.80, .56), (.72, .50), (.62, .44), (.60, .30), (.45, .24)], m=black(), parent=g, close=False); c = mat('coat', '#16305e', 0, .02, coat=1); lathe([(.72, .50), (.55, .575), (.30, .63), (.0001, .65)], m=c, parent=g, close=False)
    for r, z, col in ((.34, .652, '#3d6bd8'), (.16, .672, '#b7702c')): lathe([(r, z - .03), (r * .5, z), (.0001, z + .006)], m=mat(f'refl{col}', col, 0, .05, coat=1), parent=g, close=False)
    return 'sky', dict(look=(0, 0, .95), cam=(0, -8.4, 2.2))
def timer():
    g = group((0, 0, 1.08), (80, 0, -14)); s = steel(); lathe([(.0001, -.20), (.70, -.19), (.92, -.10), (.97, .02), (.95, .12), (.86, .17), (.83, .15)], m=s, parent=g, close=False); cyl(.84, .02, (0, 0, .07), m=paper(), parent=g)
    for i in range(60): a = R(6 * i); L = .11 if i % 5 == 0 else .05; box((.018 if i % 5 == 0 else .009, L, .004), ((.78 - L/2)*math.sin(a), (.78 - L/2)*math.cos(a), .093), (0, 0, -6 * i), inkm(), .001, parent=g)
    for i in range(12): a = R(30 * i); text(str(i * 5 or 60), .12, (.57*math.sin(a), .57*math.cos(a), .095), m=inkm(), parent=g)
    box((.022, .80, .012), (.60 * .32*math.sin(R(48)) * 1.6, .32*math.cos(R(48)) * .98, .112), (0, 0, -48), brick(), .003, parent=g); cyl(.05, .03, (0, 0, .10), m=brick(), parent=g); lathe([(.86, .15), (.60, .20), (.0001, .225)], m=glass(), parent=g, close=False)
    cyl(.10, .16, (0, .94, 0), (-90, 0, 0), s, parent=g); cyl(.15, .12, (0, 1.10, 0), (-90, 0, 0), mat('knurl', '#b9bfc8', 1, .3, bump=.22, scale=150, kind='knurl'), parent=g)
    for a in (-42, 42): h = group((0, 0, 0), (0, 0, a), parent=g); cyl(.06, .12, (0, .95, 0), (-90, 0, 0), s, parent=h); cyl(.085, .07, (0, 1.06, 0), (-90, 0, 0), s, parent=h)
    tube([(.13*math.cos(R(a)), 1.36 + .13*math.sin(R(a)), 0) for a in range(0, 360, 12)], .024, s, True, parent=g); return 'sun', dict(look=(0, 0, 1.2), cam=(0, -9.4, 2.2))
def trophy(g=None):
    g = g or group(); d = gold(); box((.98, .98, .34), (0, 0, .17), m=mat('marble', '#14213f', 0, .2, coat=1, bump=.03, scale=5), bevel=.03, parent=g); box((.44, .012, .16), (0, -.496, .18), m=d, bevel=.01, parent=g); lathe([(.36, .34), (.36, .40)] + curve([(.34, .41), (.20, .48), (.09, .60), (.075, .72), (.13, .80), (.075, .88), (.10, .98), (.34, 1.14), (.56, 1.42), (.66, 1.80), (.70, 2.12)]) + [(.74, 2.16), (.70, 2.17)] + curve([(.68, 2.10), (.62, 1.82), (.52, 1.46), (.30, 1.20), (.0001, 1.12)]), m=d, parent=g, close=False)
    for s in (-1, 1): tube([(s*.60, 0, 1.96), (s*.92, 0, 2.02), (s*1.02, 0, 1.70), (s*.80, 0, 1.42), (s*.50, 0, 1.36)], .042, d, parent=g, nurbs=True)
    star(.24, .096, .08, d, (0, -.655, 1.74), (82, 0, 0), parent=g); return 'tulip', dict(look=(0, 0, 1.12), cam=(0, -9.8, 2.4))
def medal(g=None):
    g = g or group((0, 0, 1.42), (90, 0, 0)); d = gold(); cyl(.60, .10, (0, -.62, -.05), m=d, b=.03, parent=g); tube([(.53*math.cos(R(a)), .53*math.sin(R(a)) - .62, .055) for a in range(0, 360, 6)], .02, d, True, parent=g); star(.40, .16, .09, d, (0, -.62, .05), parent=g); tube([(.09*math.cos(R(a)), .09*math.sin(R(a)) + .06, 0) for a in range(0, 360, 15)], .022, d, True, parent=g); box((.50, .06, .05), (0, .16, 0), m=d, bevel=.015, parent=g)
    for i, (x, w, c, n) in enumerate(((-.16, .12, '#17305f', 'r1'), (-.08, .05, '#d9a441', 'r2'), (0, .12, '#17305f', 'r1'), (.08, .05, '#d9a441', 'r2'), (.16, .12, '#17305f', 'r1'))): box((w, .98, .018), (x * 1.02, .66, 0), m=cloth(c, n), bevel=.003, parent=g)
    box((.54, .10, .06), (0, 1.18, 0), m=d, bevel=.02, parent=g); return 'tulip', dict(look=(0, 0, 1.52), cam=(1.2, -9.6, 2.3))
def bars():
    m = mat('barm', '#15181d', 0, .4, coat=.4); s = steel()
    for y in (-.62, .62):
        tube([(-1.5, y, 1.5), (1.5, y, 1.5)], .055, mat('knurl', '#b9bfc8', 1, .3, bump=.22, scale=150, kind='knurl')); [tube([(x, y, .05), (x, y, 1.48)], .045, m) for x in (-1.2, 1.2)]; tube([(-1.5, y, .05), (1.5, y, .05)], .05, m); [cyl(.075, .10, (x, y, 1.44), m=s) for x in (-1.2, 1.2)]; [cyl(.066, .04, (x, y, 1.5), (0, 90, 0), rubber()) for x in (-1.53, 1.49)]
    [tube([(x, -.62, .05), (x, .62, .05)], .045, m) for x in (-1.2, 1.2)]; return 'sun', dict(look=(0, 0, .8), cam=(4.2, -9.2, 3.0))
def abs_():
    r = mat('mat', '#1c2f57', 0, .8, bump=.35, scale=90); box((2.9, 1.25, .06), (0, .1, .03), (0, 0, -8), r, .03)
    b = group((.55, -.05, .68), (52, 14, 20)); lathe([(.62*math.cos(R(a)), .62*math.sin(R(a))) for a in range(-90, 91, 3)], m=mat('medball', '#14171c', 0, .56, bump=.55, scale=26, kind='leather'), parent=b)
    lathe([(.617, -.150), (.632, -.140), (.645, 0), (.632, .140), (.617, .150)], m=mat('medband', '#24508f', 0, .5, bump=.7, scale=34, kind='knurl'), parent=b)
    for z in (-.152, .152): tube([(.616*math.cos(R(a)), .616*math.sin(R(a)), z) for a in range(0, 360, 6)], .013, gold(), True, parent=b)
    cyl(.17, .05, (0, 0, .602), m=gold(), parent=b); cyl(.135, .05, (0, 0, .610), m=mat('medplate', '#14171c', 0, .5), parent=b)
    g = group((-.85, .15, .15), (0, 90, 60)); lathe([(.10, -.62), (.12, -.60), (.12, .60), (.10, .62)], m=rubber(), parent=g); return 'tulip', dict(look=(0, 0, .5), cam=(1.0, -8.8, 3.4))
def rope():
    P = [(1.05, -.55, .09), (.2, -.85, .05), (-1.1, -.6, .05), (-1.5, .1, .05), (-.7, .75, .05), (.5, .65, .05), (1.0, .05, .06), (.3, -.35, .10), (-.6, -.2, .11), (-.8, .25, .11), (.0, .42, .11), (.9, .55, .09), (1.35, .30, .09)]; tube(P, .035, mat('cord', '#15181d', 0, .5, coat=.3), nurbs=True)
    for (x, y, z), rz in (((1.05, -.55, .1), 12), ((1.35, .30, .1), 22)): g = group((x, y, z), (0, 90, rz)); lathe([(.05, 0), (.085, .04), (.10, .3), (.085, .62), (.095, .80), (.06, .86)], m=mat('grip2', '#1c2f57', 0, .6, bump=.6, scale=40, kind='knurl'), parent=g); cyl(.092, .05, (0, 0, .80), m=gold(), parent=g); cyl(.088, .05, (0, 0, .02), m=gold(), parent=g)
    return 'sky', dict(cam=(.6, -7.8, 6.6), look=(.42, 0, .05))
def kettle():
    for x, y, s, c, n in ((-.55, .2, 1.0, '#15181d', 'k1'), (.85, -.25, .74, '#17305f', 'k2')):
        g = group((x, y, 0), (0, 0, -18), s); lathe(curve([(.40, 0), (.48, .02), (.66, .26), (.72, .55), (.66, .84), (.48, 1.05), (.25, 1.13), (.0001, 1.14)], 8), m=mat(n, c, 0, .48, bump=.35, scale=150), parent=g); tube([(-.36, 0, .92), (-.42, 0, 1.30), (-.28, 0, 1.56), (0, 0, 1.62), (.28, 0, 1.56), (.42, 0, 1.30), (.36, 0, .92)], .092, dsteel(), parent=g, nurbs=True); cyl(.235, .05, (0, -.69, .56), (90, 0, 0), gold(), b=.008, parent=g); text('16' if s == 1 else '8', .23, (0, -.743, .555), (90, 0, 0), black(), parent=g)
    return 'sun', dict(look=(.05, 0, .75), cam=(0, -8.8, 2.4))
def balance():
    g = group(); lathe([(1.15, .10), (1.18, .14), (1.18, .20), (1.12, .23)], m=black(), parent=g); lathe(curve([(1.12, .22), (1.05, .42), (.86, .62), (.55, .76), (.25, .82), (.0001, .83)]), m=mat('dome', '#17305f', 0, .5, bump=.15, scale=120), parent=g, close=False); [tube([(r*math.cos(R(a)), r*math.sin(R(a)), 0) for a in range(0, 360, 6)], .010, mat('dome2', '#2456a8', 0, .5), True, (0, 0, z), parent=g) for r, z in ((.95, .545), (.72, .69), (.45, .785))]; cyl(1.12, .1, (0, 0, .03), m=dsteel()); return 'tulip', dict(look=(0, 0, .42), cam=(0, -8.4, 3.0))
def blocks():
    g = group((0, 0, 0), (0, 0, 24)); box((2.7, .22, .08), (0, 0, .06), m=dsteel(), bevel=.02, parent=g); [box((.05, .24, .03), (-1.2 + i * .2, 0, .10), m=steel(), bevel=.005, parent=g) for i in range(13)]
    for x, y in ((-.55, -.34), (.55, .34)): h = group((x, y, .10), (0, 0, 0), parent=g); box((.60, .40, .05), (0, 0, .30), (0, -52, 0), rubber(), .02, parent=h); box((.62, .42, .03), (-.02, 0, .27), (0, -52, 0), mat('red', '#b4503f', 0, .4, coat=.5), .02, parent=h); tube([(.10, 0, .05), (.22, 0, .42)], .03, steel(), parent=h); box((.5, .2, .06), (0, -y * .45, .03), m=dsteel(), bevel=.02, parent=h)
    [box((9, .10, .006), (0, y, .003), (0, 0, 24), mat('line', '#f2efe8', 0, .8), .001) for y in (-1.7, 1.75)]; return 'tulip', dict(look=(0, 0, .3), cam=(0, -8.6, 3.6))
S = {'dumbbell': dumbbell, 'folder': folder, 'tasks': tasks, 'calendar': calendar, 'certificate': certificate, 'chart': chart, 'test': test, 'target': target, 'course': course, 'law': law, 'question': question, 'briefcase': briefcase, 'chat': chat, 'bell': bell, 'megaphone': megaphone, 'box': equip, 'heart': heart, 'gear': gear, 'key': key, 'lock': lock, 'camera': camera, 'timer': timer, 'trophy': trophy, 'medal': medal, 'bars': bars, 'abs': abs_, 'rope': rope, 'kettlebell': kettle, 'balance': balance, 'blocks': blocks}
if __name__ == '__main__':
    A = sys.argv[sys.argv.index('--') + 1:]; OUT, WID, SPP = os.path.abspath(A[0]), int(A[1]), int(A[2]); os.makedirs(OUT, exist_ok=True)
    for n in (A[3].split(',') if len(A) > 3 else S):
        try: reset(); tone, o = S[n](); s = studio(tone, w=WID, h=WID * 3 // 4, spp=SPP, **o); s.render.filepath = f'{OUT}/{n}.png'; bpy.ops.render.render(write_still=True); print('ГОТОВО', n, tone)
        except Exception as e: import traceback; print('СБОЙ', n, e); traceback.print_exc()
