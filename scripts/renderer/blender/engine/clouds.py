"""程序化云：元球揉成一团团的积云，以及铺到地平线的云海。

云不贴图：一团云 = 若干椭球元球融成一张网格；云海 = 带噪声置换的大平面。
云的材质用 engine.cel.cel_material(soft>0)，色阶边缘略软才像云。
"""

import bpy

from .cel import cel_material
from .core import grid, link, scene, shade_smooth

# 元球「名义半径」到实际球半径的比例：实测 radius=1 的单球生成网格后半轴为 0.575
# （Blender 的元球等值面比名义半径小）。cloud_mesh 里用 1/这个数 放大去补偿，
# 这样 lobes 里写的半轴就是成品云的半轴。换 Blender 大版本后用 probes/selfcheck.py 重测。
META_RADIUS = 0.575


def cloud_mesh(name, lobes, resolution=0.16):
    """lobes: [(x, y, z, sx, sy, sz)]，椭球的中心与半轴（米）。返回网格数据块（已平滑着色）。"""
    mb = bpy.data.metaballs.new(name)
    mb.resolution = resolution
    mb.render_resolution = resolution
    for x, y, z, sx, sy, sz in lobes:
        el = mb.elements.new()
        el.type = "ELLIPSOID"
        el.co = (x, y, z)
        el.radius = 1.0
        el.size_x = sx / META_RADIUS
        el.size_y = sy / META_RADIUS
        el.size_z = sz / META_RADIUS
        el.stiffness = 2.0
    probe = bpy.data.objects.new(name + "_meta", mb)
    link(probe, scene().collection)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(probe.evaluated_get(dg))
    bpy.data.objects.remove(probe, do_unlink=True)
    bpy.data.metaballs.remove(mb)
    if len(me.polygons) == 0:
        raise RuntimeError(f"元球没有生成任何面：{name}（检查 lobes 是否互相重叠到能成面）")
    me.name = name
    shade_smooth(me)
    return me


def cumulus_lobes(rng, width, depth, height):
    """积云的椭球列表：底部一排扁椭球 + 顶部若干圆鼓包。width 为横向全长。"""
    lobes = []
    n_base = max(3, int(width / (height * 0.9)))
    for i in range(n_base):
        u = (i + 0.5) / n_base - 0.5
        lobes.append((u * width * 0.82, rng.uniform(-0.12, 0.12) * depth,
                      height * 0.26 * (1.0 - abs(u) * 0.9),
                      width / n_base * 0.95, depth * 0.5 * (1.0 - abs(u) * 0.5), height * 0.26))
    for _ in range(max(2, n_base // 2)):
        u = rng.uniform(-0.32, 0.32)
        r = height * rng.uniform(0.28, 0.46)
        lobes.append((u * width, rng.uniform(-0.1, 0.1) * depth, height * rng.uniform(0.42, 0.62),
                      r * rng.uniform(1.0, 1.4), r * rng.uniform(0.8, 1.1), r))
    return lobes


def cloud(name, lobes, loc, mat, c=None, resolution=0.16):
    me = cloud_mesh(name, lobes, resolution)
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    ob.location = loc
    return link(ob, c or scene().collection)


def cloud_field(name, mat, c, rng, center, extent, count, size_range, z_range, resolution=0.3):
    """在 center 周围 extent=(半宽, 半深) 的范围里撒 count 团云，返回对象列表。"""
    out = []
    for i in range(count):
        w = rng.uniform(*size_range)
        lobes = cumulus_lobes(rng, w, w * rng.uniform(0.55, 0.8), w * rng.uniform(0.32, 0.5))
        loc = (center[0] + rng.uniform(-extent[0], extent[0]),
               center[1] + rng.uniform(-extent[1], extent[1]),
               rng.uniform(*z_range))
        out.append(cloud(f"{name}_{i:03d}", lobes, loc, mat, c, resolution))
    return out


def cloud_sea(name, size, loc, mat, c=None, subdiv=260, noise_scale=46.0, strength=5.5, detail=None):
    """云海：一张大平面 + 噪声置换出起伏的云顶。

    detail=(噪声尺度, 强度)：再叠一层更细的起伏，云顶才有「大包上叠小包」的层次。
    强度要给到噪声尺度的三分之一上下，坡度才够陡：顶面的朝向拉开了，赛璐璐才分得出亮面和阴影面
    （强度只有尺度的十分之一时整片云顶朝向一致，渲出来是一块平板色——实测强度 6 / 尺度 70 就是）。
    置换后的最高点约为 loc.z + 强度 × (1 - 0.42)，航线和机位要留在这个高度之上。
    """
    ob = grid(name, subdiv, subdiv, (size, size), loc=loc, c=c, mat=mat)
    layers = [(noise_scale, strength)] + ([detail] if detail else [])
    for i, (scale, amp) in enumerate(layers):
        tex = bpy.data.textures.new(f"{name}_noise{i}", "CLOUDS")
        tex.noise_scale = scale
        tex.noise_depth = 4
        tex.noise_basis = "IMPROVED_PERLIN"
        mod = ob.modifiers.new(f"displace{i}", "DISPLACE")
        mod.texture = tex
        mod.texture_coords = "GLOBAL"
        mod.strength = amp
        mod.mid_level = 0.42
    return ob


def sea_material(name, base="#fff3f0", shadow="#c9a6d8", horizon_col="#ffc9a0", fade=(60.0, 420.0),
                 t_lit=0.52, t_deep=0.22, soft=0.06):
    """云海材质：软边赛璐璐 + 随距离融入地平线颜色（远处不发灰，也不露出平面边缘）。"""
    return cel_material(name, base, shadow=shadow, t_lit=t_lit, t_deep=t_deep, soft=soft,
                        fade=(fade[0], fade[1], horizon_col))[0]
