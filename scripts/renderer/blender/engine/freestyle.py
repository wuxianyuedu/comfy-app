"""Freestyle 墨线增强档（lineQuality=enhanced）。

默认档保持 post.py 的 Sobel 描线不变；enhanced 档关闭 Sobel，启用 Blender Freestyle
（轮廓/边界/折痕/外轮廓/材质边界 + 曲率/方向性线宽修饰），成本更高但线条更有笔触。
"""

import bpy

from . import core

_INK = "#3a1620"


def _set(obj, key, value):
    if hasattr(obj, key):
        setattr(obj, key, value)


def _thickness_modifier(linestyle, mod_type, name):
    for mod in linestyle.thickness_modifiers:
        if mod.type == mod_type and mod.name == name:
            return mod
    try:
        return linestyle.thickness_modifiers.new(name=name, type=mod_type)
    except Exception:
        return None


def _geometry_modifier(linestyle, mod_type, name):
    for mod in linestyle.geometry_modifiers:
        if mod.type == mod_type and mod.name == name:
            return mod
    try:
        return linestyle.geometry_modifiers.new(name=name, type=mod_type)
    except Exception:
        return None


def setup_freestyle(name="anime_freestyle", width_px=2.0, color=None, opacity=1.0, taper=0.0, jitter=0.0):
    """启用 Freestyle 墨线（增强档）。返回控制句柄（与 post.setup_post 形状兼容的最小集）。

    taper 0..1：起笔/收笔收细（书法/曲率/沿描边渐变 + 去尖端）；jitter 0..1：低幅顶点抖动
    （Perlin 几何修饰器）与线宽噪声（NOISE 厚度修饰器）。两者都由合同 `render.lineStyle` 解析而来。
    """
    scene = bpy.context.scene
    view_layer = bpy.context.view_layer
    scene.render.use_freestyle = True
    view_layer.use_freestyle = True

    fs = view_layer.freestyle_settings
    fs.mode = "EDITOR"
    # 复用/新建 lineset
    lineset = fs.linesets.get(name)
    if lineset is None:
        lineset = fs.linesets.new(name)
    lineset.select_silhouette = True
    lineset.select_border = True
    lineset.select_crease = True
    lineset.select_external_contour = True
    lineset.select_material_boundary = True
    lineset.select_edge_mark = False
    lineset.select_contour = True
    # Blender 版本间字段名有差异，缺字段时跳过（不影响主线条）。
    _set(lineset, "causality", True)

    linestyle = bpy.data.linestyles.get(name)
    if linestyle is None:
        linestyle = bpy.data.linestyles.new(name)
    lineset.linestyle = linestyle

    ink = core.color(color or _INK)
    linestyle.color = (ink[0], ink[1], ink[2])
    linestyle.alpha = float(opacity)
    linestyle.thickness = max(1.0, float(width_px) * 1.2)
    _set(linestyle, "thickness_position", "CENTER")
    _set(linestyle, "caps", "ROUND")

    # 参数范围兜底（合同 schema 已限 0..1，这里防手写作业越界）。
    taper = max(0.0, min(1.0, float(taper)))
    jitter = max(0.0, min(1.0, float(jitter)))
    if taper <= 0.0:
        # 不写 lineStyle 的旧合同：保持增强档原有的固定修饰值（不是「完全无笔触」）。
        calli_min, calli_max = 0.35, 1.6
        curv_min, curv_max = 0.6, 1.8
        along_min = 0.55
        tip_len = 3.0
    else:
        calli_min = max(0.2, 1.0 - 1.5 * taper)
        calli_max = 1.0 + 1.5 * taper
        curv_min = max(0.2, 1.0 - 1.0 * taper)
        curv_max = 1.0 + 1.0 * taper
        along_min = max(0.2, 1.0 - 1.3 * taper)
        tip_len = 1.0 + 6.0 * taper

    # 方向性线宽（书法感）：沿笔触方向变化，强度随 taper。
    calli = _thickness_modifier(linestyle, "CALLIGRAPHY", "calligraphy")
    if calli:
        _set(calli, "orientation", 60.0)
        _set(calli, "min_thickness", calli_min)
        _set(calli, "max_thickness", calli_max)
        _set(calli, "thickness_min", calli_min)
        _set(calli, "thickness_max", calli_max)

    # 曲率线宽：弯曲处更粗，强度随 taper。
    curv = _thickness_modifier(linestyle, "CURVATURE_3D", "curvature")
    if curv:
        _set(curv, "min_curvature", 0.0)
        _set(curv, "max_curvature", 0.5)
        _set(curv, "curvature_min", 0.0)
        _set(curv, "curvature_max", 0.5)
        _set(curv, "min_thickness", curv_min)
        _set(curv, "max_thickness", curv_max)
        _set(curv, "thickness_min", curv_min)
        _set(curv, "thickness_max", curv_max)

    # 沿描边渐变：两端收细（taper 越大收得越细）。
    along = _thickness_modifier(linestyle, "ALONG_STROKE", "along_stroke")
    if along:
        _set(along, "value_min", along_min)
        _set(along, "value_max", 1.0)

    # 去尖端毛刺 / 收笔收细。
    tip = _geometry_modifier(linestyle, "TIP_REMOVER", "tip_remover")
    if tip:
        _set(tip, "tip_length", tip_len)

    # 抖动（jitter）：低幅顶点抖动（Perlin 2D）+ 线宽噪声（NOISE 厚度修饰器）；t=0 时保持稳定线。
    if jitter > 0.0:
        noise = _thickness_modifier(linestyle, "NOISE", "jitter")
        if noise:
            _set(noise, "amplitude", 0.4 + 2.0 * jitter)
            _set(noise, "period", 18.0)
            _set(noise, "seed", 7)
            _set(noise, "use_asymmetric", True)
        perlin = _geometry_modifier(linestyle, "PERLIN_NOISE_2D", "jitter")
        if perlin:
            _set(perlin, "frequency", 6.0)
            _set(perlin, "amplitude", 0.6 + 2.4 * jitter)
            _set(perlin, "octaves", 2)
            _set(perlin, "angle", 0.0)
            _set(perlin, "seed", 7)

    return {"tree": None, "effect": None, "line_width": None, "line_mask": None, "boil": None, "freestyle": True}
