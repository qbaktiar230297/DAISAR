# realistic metal and enamel emblem: blender -b -P emblem.py -- OUT frames size samples
import bpy, math, os, sys
from mathutils import Vector
A = sys.argv[sys.argv.index('--') + 1:]; OUT, FRAMES, SIZE, SPP = os.path.abspath(A[0]), int(A[1]), int(A[2]), int(A[3])
bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene
def mat(name, color, metal, rough, coat=0, bump=0):
    m = bpy.data.materials.new(name); m.use_nodes = True; n = m.node_tree.nodes; b = n['Principled BSDF']; b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    if coat: b.inputs['Coat Weight'].default_value = coat; b.inputs['Coat Roughness'].default_value = .04
    if bump:
        t = n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = 260; t.inputs['Detail'].default_value = 6; u = n.new('ShaderNodeBump'); u.inputs['Strength'].default_value = bump; u.inputs['Distance'].default_value = .004; m.node_tree.links.new(t.outputs['Fac'] if 'Fac' in t.outputs else t.outputs[0], u.inputs['Height']); m.node_tree.links.new(u.outputs['Normal'], b.inputs['Normal'])
    return m
GOLD = mat('gold', (1.0, .62, .20), 1, .2, bump=.12); GOLD2 = mat('gold2', (1.0, .66, .26), 1, .34, bump=.3); NAVY = mat('navy', (.010, .040, .19), .0, .28, coat=1); BLUE = mat('blue', (.012, .10, .62), .0, .22, coat=1)
def outline(k=1, n=40):  # heater shield, top edge with a soft peak
    P = []
    def bez(a, b, c, d):
        for i in range(n): t = i / n; P.append(tuple((1-t)**3*a[j] + 3*(1-t)**2*t*b[j] + 3*(1-t)*t*t*c[j] + t**3*d[j] for j in (0, 1)))
    bez((0, 1.22), (.34, 1.05), (.66, .98), (1.0, 1.0)); bez((1.0, 1.0), (1.06, .1), (.86, -.74), (0, -1.36)); bez((0, -1.36), (-.86, -.74), (-1.06, .1), (-1.0, 1.0)); bez((-1.0, 1.0), (-.66, .98), (-.34, 1.05), (0, 1.22))
    return [(x * k, y * k + (1 - k) * -.05) for x, y in P]
def plate(name, pts, depth, bevel, m, z=0, seg=5):
    c = bpy.data.curves.new(name, 'CURVE'); c.dimensions = '2D'; c.fill_mode = 'BOTH'; c.extrude = depth; c.bevel_depth = bevel; c.bevel_resolution = seg; s = c.splines.new('POLY'); s.points.add(len(pts) - 1); s.use_cyclic_u = True
    for p, (x, y) in zip(s.points, pts): p.co = (x, y, 0, 1)
    o = bpy.data.objects.new(name, c); o.location.z = z; o.data.materials.append(m); S.collection.objects.link(o); return o
def tube(name, pts, r, m, z):
    c = bpy.data.curves.new(name, 'CURVE'); c.dimensions = '3D'; c.bevel_depth = r; c.bevel_resolution = 8; s = c.splines.new('POLY'); s.points.add(len(pts) - 1); s.use_cyclic_u = True
    for p, (x, y) in zip(s.points, pts): p.co = (x, y, 0, 1)
    o = bpy.data.objects.new(name, c); o.location.z = z; o.data.materials.append(m); S.collection.objects.link(o); return o
def star(name, R, r, h, m, z, y=0, rays=5):  # faceted star
    V = [(0, y, h)] + [((R if i % 2 == 0 else r) * math.sin(math.pi * i / rays), y + (R if i % 2 == 0 else r) * math.cos(math.pi * i / rays), 0) for i in range(rays * 2)] + [(0, y, -.02)]; N = rays * 2
    F = [(0, 1 + (i + 1) % N, 1 + i) for i in range(N)] + [(N + 1, 1 + i, 1 + (i + 1) % N) for i in range(N)]
    me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); me.update(); o = bpy.data.objects.new(name, me); o.location.z = z; me.materials.append(m); S.collection.objects.link(o); b = o.modifiers.new('b', 'BEVEL'); b.width = .012; b.segments = 3; b.limit_method = 'ANGLE'; b.angle_limit = math.radians(18); return o
parts = [plate('back', outline(1.0), .10, .05, GOLD), plate('field', outline(.86), .02, .02, NAVY, .135), tube('rim', outline(.955), .052, GOLD, .15), tube('rim2', outline(.845), .018, GOLD, .165)]
# sun rays under the star, then the star itself
rays = []
for i in range(40):
    a = 2 * math.pi * i / 40; r0, r1 = .30, .66 if i % 2 == 0 else .56; w = .017; d = Vector((math.sin(a), math.cos(a))); q = Vector((d.y, -d.x)) * w
    pts = [(d.x*r0+q.x*.5, d.y*r0+q.y*.5), (d.x*r1+q.x, d.y*r1+q.y), (d.x*(r1+.035), d.y*(r1+.035)), (d.x*r1-q.x, d.y*r1-q.y), (d.x*r0-q.x*.5, d.y*r0-q.y*.5)]; rays.append(plate(f'ray{i}', pts, .006, .006, GOLD2, .17, 2))
disc = [(math.sin(2*math.pi*i/96)*.36, math.cos(2*math.pi*i/96)*.36) for i in range(96)]
parts += rays + [plate('disc', disc, .02, .012, BLUE, .185), tube('ring', disc, .020, GOLD, .20), star('star', .325, .128, .085, GOLD, .215)]
root = bpy.data.objects.new('root', None); S.collection.objects.link(root)
for o in parts: o.parent = root
root.location.y = .07
cam = bpy.data.cameras.new('c'); cam.lens = 85; co = bpy.data.objects.new('c', cam); co.location = (0, 0, 9.0); S.collection.objects.link(co); S.camera = co
def area(loc, size, power, color=(1, 1, 1), sy=None):
    l = bpy.data.lights.new('a', 'AREA'); l.energy = power; l.size = size; l.color = color
    if sy: l.shape = 'RECTANGLE'; l.size_y = sy
    o = bpy.data.objects.new('a', l); o.location = loc; o.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); S.collection.objects.link(o)
area((-4.2, 3.6, 4.6), 3.2, 520); area((4.6, 1.2, 3.4), 1.0, 260, (1, .93, .82), 5); area((0, -4.6, 3.0), 3.4, 90, (.72, .84, 1)); area((0, 5.4, -1.2), 4, 160)
W = bpy.data.worlds.new('w'); S.world = W; W.use_nodes = True; nt = W.node_tree; bg = nt.nodes['Background']; g = nt.nodes.new('ShaderNodeTexGradient'); g.gradient_type = 'EASING'; tc = nt.nodes.new('ShaderNodeTexCoord'); mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Rotation'].default_value = (0, 0, math.pi / 2); mp.inputs['Location'].default_value = (.5, .5, 0); mp.inputs['Scale'].default_value = (.5, .5, .5); cr = nt.nodes.new('ShaderNodeValToRGB'); cr.color_ramp.elements[0].color = (.05, .08, .16, 1); cr.color_ramp.elements[1].color = (.92, .95, 1, 1)
nt.links.new(tc.outputs['Generated'], mp.inputs[0]); nt.links.new(mp.outputs[0], g.inputs[0]); nt.links.new(g.outputs[0], cr.inputs[0]); nt.links.new(cr.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = .55
S.render.engine = 'CYCLES'; S.cycles.samples = SPP; S.cycles.use_denoising = True; S.render.film_transparent = True; S.render.resolution_x = S.render.resolution_y = SIZE; S.render.image_settings.file_format = 'PNG'; S.render.image_settings.color_mode = 'RGBA'; S.view_settings.view_transform = 'AgX'; S.view_settings.look = 'AgX - Medium High Contrast'; S.view_settings.exposure = .35
P = bpy.context.preferences.addons['cycles'].preferences
for kind in ('OPTIX', 'CUDA'):
    try: P.compute_device_type = kind; P.get_devices(); [setattr(d, 'use', d.type == kind) for d in P.devices]; S.cycles.device = 'GPU'; break
    except Exception as e: print(kind, e)
S.frame_start, S.frame_end = 0, FRAMES - 1
for f in range(FRAMES):
    a = 2 * math.pi * f / max(FRAMES, 1); root.rotation_euler = (math.radians(-7 + 3.5 * math.cos(a)), math.radians(24 * math.sin(a) if FRAMES > 1 else -17), 0); S.render.filepath = f'{OUT}{f:03d}.png'; bpy.ops.render.render(write_still=True)
