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


def setup_freestyle(name="anime_freestyle", width_px=2.0, color=None, opacity=1.0):
    """启用 Freestyle 墨线（增强档）。返回控制句柄（与 post.setup_post 形状兼容的最小集）。"""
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

    # 方向性线宽（书法感）：沿笔触方向变化。
    calli = _thickness_modifier(linestyle, "CALLIGRAPHY", "calligraphy")
    if calli:
        _set(calli, "orientation", 60.0)
        _set(calli, "min_thickness", 0.35)
        _set(calli, "max_thickness", 1.6)
        _set(calli, "thickness_min", 0.35)
        _set(calli, "thickness_max", 1.6)

    # 曲率线宽：弯曲处更粗。
    curv = _thickness_modifier(linestyle, "CURVATURE_3D", "curvature")
    if curv:
        _set(curv, "min_curvature", 0.0)
        _set(curv, "max_curvature", 0.5)
        _set(curv, "curvature_min", 0.0)
        _set(curv, "curvature_max", 0.5)
        _set(curv, "min_thickness", 0.6)
        _set(curv, "max_thickness", 1.8)
        _set(curv, "thickness_min", 0.6)
        _set(curv, "thickness_max", 1.8)

    # 沿描边渐变：两端收细。
    along = _thickness_modifier(linestyle, "ALONG_STROKE", "along_stroke")
    if along:
        _set(along, "value_min", 0.55)
        _set(along, "value_max", 1.0)

    # 去尖端毛刺。
    tip = _geometry_modifier(linestyle, "TIP_REMOVER", "tip_remover")
    if tip:
        _set(tip, "tip_length", 3.0)

    return {"tree": None, "effect": None, "line_width": None, "line_mask": None, "boil": None, "freestyle": True}
