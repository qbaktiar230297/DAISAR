# turning awards with a transparent background: blender -b -P awards.py -- OUTDIR size samples frames
import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from objects import *
A = sys.argv[sys.argv.index('--') + 1:]; OUT, SZ, SPP, N = os.path.abspath(A[0]), int(A[1]), int(A[2]), int(A[3]); os.makedirs(OUT, exist_ok=True)
for name, fn, look, dist in (('medal', medal, 1.52, 9.2), ('trophy', trophy, 1.12, 9.4)):
    s = reset(); piv = group(); fn(group((0, 0, 1.42), (90, 0, 0), parent=piv) if name == 'medal' else group(parent=piv)); s = studio('tulip', w=SZ, h=SZ, spp=SPP, transparent=True, look=(0, 0, look), cam=(0, -dist, look + .7))
    for f in range(N): piv.rotation_euler = (0, 0, R(30) * math.sin(2 * math.pi * f / N) if name == 'medal' else R(26) * math.sin(2 * math.pi * f / N)); s.render.filepath = f'{OUT}/{name}_{f:02d}.png'; bpy.ops.render.render(write_still=True)
    print('ГОТОВО', name)
