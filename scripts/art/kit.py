# studio kit: materials, shapes, light and backdrop shared by all still lifes
import bpy, math, sys, random
from mathutils import Vector, Euler
R = math.radians
def lin(h):
    c = [int(h[i:i+2], 16) / 255 for i in (1, 3, 5)]; return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c)
TONE = {'sky': '#2a4470', 'sun': '#97723f', 'tulip': '#6d3a32'}
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True); M.clear(); return bpy.context.scene
M = {}
def out(n, *names):
    for x in names:
        if x in n.outputs: return n.outputs[x]
    return n.outputs[0]
def mat(name, color='#888888', metal=0, rough=.5, coat=0, bump=0, scale=60, kind='noise', emit=0, sheen=0, trans=0, spec=.5):
    if name in M: return M[name]
    m = bpy.data.materials.new(name); m.use_nodes = True; T = m.node_tree; b = T.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (*lin(color), 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    if coat: b.inputs['Coat Weight'].default_value = coat; b.inputs['Coat Roughness'].default_value = .06
    if sheen: b.inputs['Sheen Weight'].default_value = sheen
    if trans: b.inputs['Transmission Weight'].default_value = trans; b.inputs['IOR'].default_value = 1.45
    if emit: b.inputs['Emission Color'].default_value = (*lin(color), 1); b.inputs['Emission Strength'].default_value = emit
    if bump:
        co = T.nodes.new('ShaderNodeTexCoord')
        if kind == 'leather': t = T.nodes.new('ShaderNodeTexVoronoi'); t.feature = 'DISTANCE_TO_EDGE'; t.inputs['Scale'].default_value = scale; h = out(t, 'Distance')
        elif kind == 'brush': mp = T.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (1, 1, 60); T.links.new(co.outputs['Object'], mp.inputs[0]); t = T.nodes.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = scale; T.links.new(mp.outputs[0], t.inputs['Vector']); h = out(t, 'Fac', 'Factor')
        elif kind == 'knurl': t = T.nodes.new('ShaderNodeTexVoronoi'); t.inputs['Scale'].default_value = scale; h = out(t, 'Distance')
        else: t = T.nodes.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = scale; t.inputs['Detail'].default_value = 8; h = out(t, 'Fac', 'Factor')
        if kind != 'brush': T.links.new(co.outputs['Object'], t.inputs['Vector'])
        u = T.nodes.new('ShaderNodeBump'); u.inputs['Strength'].default_value = bump; u.inputs['Distance'].default_value = .01; T.links.new(h, u.inputs['Height']); T.links.new(u.outputs['Normal'], b.inputs['Normal'])
    M[name] = m; return m
gold = lambda: mat('gold', '#e8b04a', 1, .24, bump=.05, scale=30)
brass = lambda: mat('brass', '#cf9a45', 1, .27, bump=.06, scale=24)
steel = lambda: mat('steel', '#c9ced6', 1, .22, bump=.04, scale=40)
dsteel = lambda: mat('dsteel', '#5a626e', 1, .34)
rubber = lambda: mat('rubber', '#15181d', 0, .62, bump=.25, scale=180)
black = lambda: mat('black', '#0d0f13', 0, .38, coat=.3)
navy = lambda: mat('navyL', '#14264c', 0, .46, bump=.35, scale=38, kind='leather', coat=.12)
brown = lambda: mat('brownL', '#4a2a19', 0, .48, bump=.35, scale=34, kind='leather', coat=.14)
paper = lambda: mat('paper', '#f3efe6', 0, .82, bump=.08, scale=160)
inkm = lambda: mat('ink', '#1a2b50', 0, .7)
grey = lambda: mat('greyline', '#a9adb6', 0, .8)
brick = lambda: mat('brick', '#a8432f', 0, .5)
ochre = lambda: mat('ochre', '#d39a42', 0, .5)
cloth = lambda c, n: mat(n, c, 0, .74, bump=.3, scale=260)
glass = lambda: mat('glass', '#ffffff', 0, .02, trans=1)
def add(o, m=None, parent=None):
    if m: o.data.materials.append(m)
    bpy.context.scene.collection.objects.link(o)
    if parent: o.parent = parent
    return o
def group(loc=(0, 0, 0), rot=(0, 0, 0), s=1, parent=None):
    o = bpy.data.objects.new('g', None); o.location = loc; o.rotation_euler = [R(a) for a in rot]; o.scale = (s, s, s); return add(o, parent=parent)
def smooth(o, ang=35):
    for p in o.data.polygons: p.use_smooth = True
    try:
        for e in o.data.edges: pass
        o.data.set_sharp_from_angle(angle=R(ang))
    except Exception: pass
    return o
def mesh(V, F, loc=(0, 0, 0), rot=(0, 0, 0), m=None, bevel=0, seg=4, parent=None, sm=35):
    me = bpy.data.meshes.new('m'); me.from_pydata(V, [], F); me.validate(); me.update(); o = bpy.data.objects.new('m', me); o.location = loc; o.rotation_euler = [R(a) for a in rot]; add(o, m, parent)
    if bevel: b = o.modifiers.new('b', 'BEVEL'); b.width = bevel; b.segments = seg; b.limit_method = 'ANGLE'; b.angle_limit = R(30)
    return smooth(o, sm)
def box(size, loc=(0, 0, 0), rot=(0, 0, 0), m=None, bevel=.02, seg=4, parent=None):
    x, y, z = [s / 2 for s in size]; V = [(a*x, b*y, c*z) for a in (-1, 1) for b in (-1, 1) for c in (-1, 1)]; F = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]; return mesh(V, F, loc, rot, m, bevel, seg, parent)
def curve(P, k=6):  # smooth profile through the points
    Q = [P[0]] + list(P) + [P[-1]]; O = []
    for i in range(1, len(Q) - 2):
        a, b, c, d = Q[i-1:i+3]
        for j in range(k): t = j / k; O.append(tuple(max(0 if n == 0 else -99, .5 * (2*b[n] + (c[n]-a[n])*t + (2*a[n]-5*b[n]+4*c[n]-d[n])*t*t + (3*b[n]-a[n]-3*c[n]+d[n])*t**3)) for n in (0, 1)))
    return O + [tuple(P[-1])]
def lathe(prof, loc=(0, 0, 0), rot=(0, 0, 0), m=None, n=128, parent=None, close=True, bevel=0, sm=35):
    V, F = [], []; k = len(prof)
    for i in range(n):
        a = 2 * math.pi * i / n; V += [(r * math.cos(a), r * math.sin(a), z) for r, z in prof]
    for i in range(n):
        j = (i + 1) % n; F += [(i*k + q, j*k + q, j*k + q + 1, i*k + q + 1) for q in range(k - 1)]
    if close: F += [tuple(i*k for i in range(n))[::-1], tuple(i*k + k - 1 for i in range(n))]
    return mesh(V, F, loc, rot, m, bevel, 3, parent, sm)
def cyl(r, h, loc=(0, 0, 0), rot=(0, 0, 0), m=None, b=.01, n=96, parent=None):
    b = min(b, r * .45, h * .45); P = [(max(r - b, .0001), 0), (r - b * .3, b * .3), (r, b), (r, h - b), (r - b * .3, h - b * .3), (max(r - b, .0001), h)]; return lathe(P, loc, rot, m, n, parent)
def tube(pts, r, m=None, cyclic=False, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, res=6, nurbs=False, taper=None):
    c = bpy.data.curves.new('t', 'CURVE'); c.dimensions = '3D'; c.bevel_depth = r; c.bevel_resolution = res; c.use_fill_caps = True; c.resolution_u = 16; s = c.splines.new('NURBS' if nurbs else 'POLY'); s.points.add(len(pts) - 1); s.use_cyclic_u = cyclic
    if nurbs: s.order_u = 4; s.use_endpoint_u = not cyclic
    for i, (p, q) in enumerate(zip(s.points, pts)): p.co = (*q, 1); p.radius = taper[i] if taper else 1
    o = bpy.data.objects.new('t', c); o.location = loc; o.rotation_euler = [R(a) for a in rot]; return add(o, m, parent)
def plate(pts, depth, bevel, m, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, holes=(), seg=4):
    c = bpy.data.curves.new('p', 'CURVE'); c.dimensions = '2D'; c.fill_mode = 'BOTH'; c.extrude = depth; c.bevel_depth = bevel; c.bevel_resolution = seg
    for P in (pts, *holes):
        s = c.splines.new('POLY'); s.points.add(len(P) - 1); s.use_cyclic_u = True
        for p, (x, y) in zip(s.points, P): p.co = (x, y, 0, 1)
    o = bpy.data.objects.new('p', c); o.location = loc; o.rotation_euler = [R(a) for a in rot]; return add(o, m, parent)
def rrect(w, h, r, n=10):
    P = []
    for cx, cy, a in ((w/2-r, h/2-r, 0), (-w/2+r, h/2-r, 90), (-w/2+r, -h/2+r, 180), (w/2-r, -h/2+r, 270)): P += [(cx + r*math.cos(R(a + 90*i/n)), cy + r*math.sin(R(a + 90*i/n))) for i in range(n + 1)]
    return P
def ring(r, n=96, c=(0, 0)): return [(c[0] + r*math.cos(2*math.pi*i/n), c[1] + r*math.sin(2*math.pi*i/n)) for i in range(n)]
def text(s, size, loc=(0, 0, 0), rot=(0, 0, 0), m=None, parent=None, ext=.002, align='CENTER', bold=True):
    c = bpy.data.curves.new('x', 'FONT'); c.body = s; c.size = size; c.extrude = ext; c.align_x = align; c.align_y = 'CENTER'
    try: c.font = bpy.data.fonts.load('C:/Windows/Fonts/' + ('segoeuib.ttf' if bold else 'segoeui.ttf'), check_existing=True)
    except Exception: pass
    o = bpy.data.objects.new('x', c); o.location = loc; o.rotation_euler = [R(a) for a in rot]; return add(o, m, parent)
def star(R0, r0, h, m, loc=(0, 0, 0), rot=(0, 0, 0), parent=None, rays=5):
    N = rays * 2; V = [(0, 0, h)] + [((R0 if i % 2 == 0 else r0) * math.sin(math.pi*i/rays), (R0 if i % 2 == 0 else r0) * math.cos(math.pi*i/rays), 0) for i in range(N)] + [(0, 0, -.01)]; F = [(0, 1+(i+1) % N, 1+i) for i in range(N)] + [(N+1, 1+i, 1+(i+1) % N) for i in range(N)]; return mesh(V, F, loc, rot, m, .008, 3, parent, 12)
def studio(tone, cam=(0, -9.2, 3.4), look=(0, 0, .8), lens=85, transparent=False, w=1200, h=900, spp=72, key=1.0):
    S = bpy.context.scene
    def area(loc, size, power, color=(1, 1, 1), sy=None, to=look):
        l = bpy.data.lights.new('a', 'AREA'); l.energy = power * key; l.size = size; l.color = color
        if sy: l.shape = 'RECTANGLE'; l.size_y = sy
        o = bpy.data.objects.new('a', l); o.location = loc; o.rotation_euler = (Vector(to) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); S.collection.objects.link(o)
    area((-5.2, -3.4, 5.6), 2.2, 620); area((5.6, -1.2, 3.2), .8, 190, (1, .95, .88), 4); area((1.8, 4.4, 5.6), 2.0, 300); area((0, -8, 1.4), 5, 42, (.9, .94, 1))
    if not transparent:
        c = lin(TONE[tone]); m = bpy.data.materials.new('bg'); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Roughness'].default_value = .92; b.inputs['Specular IOR Level'].default_value = .12
        P = [(-26, 0)] + [(6 + 5*math.sin(R(a)), 5 - 5*math.cos(R(a))) for a in range(0, 91, 6)] + [(11, 26)]; V = [(x, y, z) for x in (-40, 40) for y, z in P]; k = len(P); F = [(i, i+1, k+i+1, k+i) for i in range(k-1)]; mesh(V, F, m=m, sm=80)
    W = bpy.data.worlds.new('w'); S.world = W; W.use_nodes = True; bg = W.node_tree.nodes['Background']; bg.inputs[0].default_value = (.80, .84, .92, 1) if tone == 'sky' else (.92, .87, .82, 1); bg.inputs[1].default_value = .30
    cd = bpy.data.cameras.new('c'); cd.lens = lens; co = bpy.data.objects.new('c', cd); co.location = cam; co.rotation_euler = (Vector(look) - Vector(cam)).to_track_quat('-Z', 'Y').to_euler(); S.collection.objects.link(co); S.camera = co; cd.dof.use_dof = True; cd.dof.focus_distance = (Vector(look) - Vector(cam)).length - .4; cd.dof.aperture_fstop = 5.6
    S.render.engine = 'CYCLES'; S.cycles.samples = spp; S.cycles.use_denoising = True; S.render.film_transparent = transparent; S.render.resolution_x, S.render.resolution_y = w, h; S.render.image_settings.file_format = 'PNG'; S.render.image_settings.color_mode = 'RGBA' if transparent else 'RGB'; S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Medium High Contrast'; S.view_settings.exposure = .30
    A = bpy.context.preferences.addons['cycles'].preferences; A.compute_device_type = 'OPTIX'; A.get_devices(); [setattr(d, 'use', d.type == 'OPTIX') for d in A.devices]; S.cycles.device = 'GPU'; return S
