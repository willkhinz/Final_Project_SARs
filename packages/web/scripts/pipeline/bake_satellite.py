#!/usr/bin/env python3
"""Prepare the landing page's satellite model (sar-world/site/models/) from a downloaded FBX + PBR texture set.

  python3 scripts/bake_satellite.py /path/to/meteor-m2-no2     # folder with source/*.fbx and textures/*.png

Geometry: runs Blender headless (/opt/homebrew/bin/blender) to import the FBX, apply transforms, centre it on its
bounding box and export a mesh-only GLB (glTF Y-up). Materials are rebuilt in three.js (site/stage.js), so textures are
written separately as 1024 px WebP: diffuse (sRGB), orm (R = ambient occlusion, G = roughness, B = metalness) and an
8-bit normal map. The downloaded files are only read, never executed.
"""
import glob
import os
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image

BLENDER = '/opt/homebrew/bin/blender'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'sar-world', 'site', 'models')
SIZE = 1024

BLENDER_SCRIPT = '''
import bpy, sys
from mathutils import Vector
src, dst = sys.argv[sys.argv.index('--') + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src)
ms = [o for o in bpy.context.scene.objects if o.type == 'MESH']
for o in bpy.context.scene.objects: o.select_set(o in ms)
bpy.context.view_layer.objects.active = ms[0]
if len(ms) > 1: bpy.ops.object.join()
o = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
lo = Vector(map(min, *[(o.matrix_world @ Vector(c)) for c in o.bound_box])); hi = Vector(map(max, *[(o.matrix_world @ Vector(c)) for c in o.bound_box]))
o.location = -(lo + hi) / 2; bpy.ops.object.transform_apply(location=True)
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', use_selection=True, export_yup=True, export_apply=True,
                          export_materials='NONE', export_image_format='NONE', export_texcoords=True, export_normals=True)
'''


def tex(folder, key):
    hits = glob.glob(os.path.join(folder, 'textures', f'*{key}*.png'))
    if not hits:
        sys.exit(f'missing *{key}*.png in {folder}/textures')
    return Image.open(hits[0])


def small(im, mode='RGB'):
    return im.convert(mode).resize((SIZE, SIZE), Image.LANCZOS)


def main():
    folder = sys.argv[1]
    os.makedirs(OUT, exist_ok=True)
    fbx = glob.glob(os.path.join(folder, 'source', '*.fbx'))[0]
    with tempfile.TemporaryDirectory() as t:
        py = os.path.join(t, 'export.py')
        open(py, 'w').write(BLENDER_SCRIPT)
        subprocess.run([BLENDER, '-b', '-P', py, '--', fbx, os.path.join(OUT, 'satellite.glb')], check=True, stdout=subprocess.DEVNULL)
    small(tex(folder, 'diffuse')).save(os.path.join(OUT, 'satellite_diffuse.webp'), quality=88, method=6)
    ao, ro, me = (np.asarray(small(tex(folder, k), 'L')) for k in ('AO', 'roughness', 'metalness'))
    Image.fromarray(np.stack([ao, ro, me], -1)).save(os.path.join(OUT, 'satellite_orm.webp'), quality=88, method=6)
    n = tex(folder, 'normal')
    n = Image.fromarray((np.asarray(n.convert('RGB' if n.mode != 'I;16' else 'RGB'), np.float32) / (65535 if n.mode == 'I;16' else 255) * 255).astype(np.uint8))
    n.resize((SIZE, SIZE), Image.LANCZOS).save(os.path.join(OUT, 'satellite_normal.webp'), quality=92, method=6)
    for f in sorted(os.listdir(OUT)):
        print(f'{f:26s} {os.path.getsize(os.path.join(OUT, f)) / 1024:.0f} KB')


if __name__ == '__main__':
    main()
