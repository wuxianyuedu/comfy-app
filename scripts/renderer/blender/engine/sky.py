"""程序化天空：只对相机可见的发光穹顶（网格）+ 纯色 World 环境光。

天穹是一张大球面，材质按「视线仰角 → 颜色」渐变，再叠太阳盘与光晕、星空；
它只被相机看到（关掉漫反射 / 光泽 / 透射 / 阴影 / 体积的射线可见性），所以
天画成什么样都不影响打在物体上的光。照亮场景的是 World 里那个均匀的环境光：
颜色、强度各一个值，可按镜头打关键帧，还能用校准板实测。

为什么不直接用 World 节点的「相机射线分流」：EEVEE 烘世界光照时两个背景是相加的
（实测：环境光 0.208 + 天空 0.298 = 读数 0.4946），夜景里「天要暗、环境光要够」做不到。
"""

import math

import bpy
from mathutils import Vector

from . import cel, core
from .core import color, scene, set_interp

nd, put, feed = cel.nd, cel.put, cel.feed
math_node, map_range, ramp = cel.math_node, cel.map_range, cel.ramp
mix_rgb = cel.mix_rgb

# 渐变色标位置（把「仰角 z ∈ [-1, 1]」映射到 0..1 之后）
P_GROUND, P_HORIZON, P_LOW, P_MID, P_ZENITH = 0.46, 0.505, 0.545, 0.68, 1.0


def make_sky(name, ambient, ground="#2a2036", horizon="#ffb37a", low="#ff8f6a", mid="#8f7ccf",
             zenith="#3b4fa8", sun_dir=(-0.6, 0.75, 0.10), sun_color="#fff3d6", sun_strength=18.0,
             sun_size_deg=1.6, glow_color="#ffc38a", glow_strength=0.9, glow_exp=18.0, stars=0.0,
             star_scale=220.0, strength=1.0, radius=6000.0, c=None):
    """建天穹并设为场景天空。返回 (穹顶对象, 控制点)。

    ambient=(颜色, 强度)：环境光，唯一照亮场景的「漫射光」。黄昏给暖桃色，夜晚给蓝紫色；
    强度按 cel.thresholds() 的 ambient 读数来定（想精确就渲一帧校准板量）。
    ground：地平线以下；horizon/low/mid/zenith：地平线、低空、中空、天顶。
    sun_dir：指向太阳的方向；sun_size_deg：太阳盘的角半径（度）。
    stars：星空强度（0 关）。strength：画出来的天的亮度（只影响观感，不影响照明）。
    radius：穹顶半径，要小于相机 clip_end、大于场景里最远的东西。
    """
    mat = bpy.data.materials.new(name)
    nt = cel._clear(mat)

    tc = nd(nt, "ShaderNodeNewGeometry", (-1400, 0))
    direction = nd(nt, "ShaderNodeVectorMath", (-1240, 0), operation="NORMALIZE")
    put(direction, 0, (tc, "Position"))
    d = (direction, "Vector")
    sep = nd(nt, "ShaderNodeSeparateXYZ", (-1200, 0))
    put(sep, "Vector", d)
    z01 = map_range(nt, (sep, "Z"), -1.0, 1.0, 0.0, 1.0, loc=(-1000, 0))
    grad = ramp(nt, [(0.0, color(ground)), (P_GROUND, color(ground)), (P_HORIZON, color(horizon)),
                     (P_LOW, color(low)), (P_MID, color(mid)), (P_ZENITH, color(zenith))],
                "EASE", (z01, "Result"), (-800, 200))
    els = grad.color_ramp.elements

    # 太阳：方向点积 → 盘 + 幂函数光晕
    sdir = Vector(sun_dir).normalized()
    sun_vec = nd(nt, "ShaderNodeCombineXYZ", (-1000, -260))
    sun_vec.inputs[0].default_value, sun_vec.inputs[1].default_value, sun_vec.inputs[2].default_value = sdir
    dot = nd(nt, "ShaderNodeVectorMath", (-800, -260), operation="DOT_PRODUCT")
    put(dot, 0, d)
    put(dot, 1, (sun_vec, "Vector"))
    cs = math.cos(math.radians(sun_size_deg))
    cs_out = math.cos(math.radians(sun_size_deg + 0.5))
    disc = map_range(nt, (dot, "Value"), cs_out, cs, 0.0, 1.0, "SMOOTHSTEP", loc=(-600, -200))
    disc_s = math_node(nt, "MULTIPLY", (disc, "Result"), sun_strength, loc=(-400, -200))
    disc_c = mix_rgb(nt, (0, 0, 0, 1), color(sun_color), (disc_s, "Value"), loc=(-200, -200))
    pos = math_node(nt, "MAXIMUM", (dot, "Value"), 0.0, loc=(-600, -420))
    pw = math_node(nt, "POWER", (pos, "Value"), glow_exp, loc=(-400, -420))
    glow_s = math_node(nt, "MULTIPLY", (pw, "Value"), glow_strength, loc=(-200, -420))
    glow_c = mix_rgb(nt, (0, 0, 0, 1), color(glow_color), (glow_s, "Value"), loc=(0, -420))

    # 星空：Voronoi 距离阈值取星点，随机亮度，地平线附近淡出
    vor = nd(nt, "ShaderNodeTexVoronoi", (-1000, 560), voronoi_dimensions="3D", feature="F1")
    put(vor, "Vector", d)
    put(vor, "Scale", star_scale)
    star_mask = map_range(nt, (vor, "Distance"), 0.028, 0.0, 0.0, 1.0, loc=(-800, 620))
    sbw = nd(nt, "ShaderNodeRGBToBW", (-800, 440))
    feed(nt, vor, "Color", sbw, "Color")
    sb = math_node(nt, "POWER", (sbw, "Val"), 5.0, loc=(-600, 440))
    star_m = math_node(nt, "MULTIPLY", (star_mask, "Result"), (sb, "Value"), loc=(-400, 560))
    fade = map_range(nt, (sep, "Z"), 0.0, 0.12, 0.0, 1.0, "SMOOTHSTEP", loc=(-600, 760))
    star_f = math_node(nt, "MULTIPLY", (star_m, "Value"), (fade, "Result"), loc=(-200, 620))
    star_s = math_node(nt, "MULTIPLY", (star_f, "Value"), max(stars, 0.0), loc=(0, 620))
    star_c = mix_rgb(nt, (0, 0, 0, 1), color("#dfe6ff"), (star_s, "Value"), loc=(200, 620))

    s1 = mix_rgb(nt, (grad, "Color"), (disc_c, 2), 1.0, "ADD", loc=(200, 0))
    s2 = mix_rgb(nt, (s1, 2), (glow_c, 2), 1.0, "ADD", loc=(400, 0))
    s3 = mix_rgb(nt, (s2, 2), (star_c, 2), 1.0, "ADD", loc=(600, 0))
    seen = cel.emission(nt, (s3, 2), strength, (800, 0))
    cel.out_surface(nt, seen, "Emission")

    # 渐变逐像素按视线方向算，不靠顶点，所以穹顶不需要密
    dome = core.uv_sphere(name, radius, (0, 0, 0), c=c, mat=mat, seg=64, rings=32)
    # 穹顶只给相机看：不挡光、不投影、不进反射和体积
    dome.visible_diffuse = False
    dome.visible_glossy = False
    dome.visible_transmission = False
    dome.visible_volume_scatter = False
    dome.visible_shadow = False

    amb_col, amb_str = ambient
    world = bpy.data.worlds.new(f"{name}_ambient")
    world.use_nodes = True
    wnt = world.node_tree
    wnt.nodes.clear()
    bg = nd(wnt, "ShaderNodeBackground", (0, 0))
    put(bg, "Color", color(amb_col))
    put(bg, "Strength", amb_str)
    # 注意是 World 输出节点：cel.out_surface 建的是材质输出节点，放进 World 树里不会报错、
    # 但真正的 World Output 没接上——世界全黑、一点环境光都不给（实测校准板读数 0）。
    feed(wnt, bg, "Background", nd(wnt, "ShaderNodeOutputWorld", (220, 0)), "Surface")
    scene().world = world

    ctl = {
        "dome": dome, "material": mat, "world": world,
        "ground": els[1], "horizon": els[2], "low": els[3], "mid": els[4], "zenith": els[5],
        "sun_dir": sun_vec, "sun_strength": disc_s.inputs[1], "sun_color": disc_c.inputs[7],
        "glow_strength": glow_s.inputs[1], "glow_color": glow_c.inputs[7], "glow_exp": pw.inputs[1],
        "stars": star_s.inputs[1], "strength": seen.inputs["Strength"],
        "ambient_color": bg.inputs["Color"], "ambient_strength": bg.inputs["Strength"],
    }
    return dome, ctl


SKY_COLORS = ("ground", "horizon", "low", "mid", "zenith")


def _apply(ctl, k, v):
    """把一个参数写到对应节点上。返回 [(所属节点树, 该值的动画数据路径)]。"""
    if k not in ctl:
        raise KeyError(f"未知的天空控制点 {k!r}，可用：{sorted(ctl)}")
    tgt = ctl[k]
    if k in SKY_COLORS:
        tgt.color = color(v)
        return [(tgt.id_data, tgt.path_from_id("color"))]
    if k == "sun_dir":
        s = Vector(v).normalized()
        for i in range(3):
            tgt.inputs[i].default_value = s[i]
        return [(tgt.id_data, tgt.inputs[i].path_from_id("default_value")) for i in range(3)]
    tgt.default_value = color(v) if tgt.type == "RGBA" else float(v)
    return [(tgt.id_data, tgt.path_from_id("default_value"))]


def set_sky(ctl, **params):
    """改天空参数（不打关键帧）。颜色传十六进制或 RGBA，sun_dir 传三元组。"""
    for k, v in params.items():
        if v is not None:
            _apply(ctl, k, v)
    return ctl


def key_sky(ctl, frame, mode="LINEAR", **params):
    """在 frame 处给天空参数打关键帧。mode=CONSTANT 用于切镜头瞬间换天，BEZIER 用于连续过渡。

    起始那一套天（含环境光）也要在起始帧打上键：关键帧之前的时间用的都是第一个键的值，
    只在后面的帧打「夜晚」的话，前面所有帧就全成了夜晚。
    """
    for k, v in params.items():
        if v is None:
            continue
        for tree, path in _apply(ctl, k, v):
            tree.keyframe_insert(path, frame=frame)
            set_interp(tree, frame, mode)
    return ctl
