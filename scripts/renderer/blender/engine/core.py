"""Blender 侧薄封装：清场、集合、网格/对象/灯光/相机、关键帧与驱动。

只依赖 bpy / bmesh / mathutils，不夹带任何影片逻辑；影片侧只组合这里的零件。
时间约定：帧从 1 开始，frame_of(t) 把秒换成帧。
"""

import math
from contextlib import contextmanager

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector

FPS = 24


def scene():
    return bpy.context.scene


def frame_of(seconds, fps=FPS):
    """秒 → 帧（帧 1 对应 0 秒）。"""
    return 1 + int(round(seconds * fps))


def seconds_of(frame, fps=FPS):
    return (frame - 1) / fps


# ---------------------------------------------------------------------------
# 清场与渲染设置
# ---------------------------------------------------------------------------

def clear_all():
    """清空对象、集合与各类数据块，回到空白场景（每次构建都从零开始，不叠加）。"""
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for attr in ("collections", "meshes", "materials", "lights", "cameras", "worlds",
                 "node_groups", "actions", "curves", "metaballs", "images", "fonts",
                 "linestyles", "textures"):
        blocks = getattr(bpy.data, attr, None)
        if blocks is None:
            continue
        for block in list(blocks):
            try:
                blocks.remove(block)
            except Exception:
                pass
    sc = scene()
    sc.world = None
    # 合成效果栈要单独清：上面只删了节点组，效果条目还留着，下一轮会带着一堆空效果跑
    for eff in list(sc.compositor_effects):
        sc.compositor_effects.remove(eff)
    for marker in list(sc.timeline_markers):
        sc.timeline_markers.remove(marker)


def setup_render(width=1920, height=1080, fps=FPS, samples=64, view_transform="AgX",
                 look="None", exposure=0.0, motion_blur=False, shutter=0.5):
    sc = scene()
    r = sc.render
    r.engine = "BLENDER_EEVEE"
    r.resolution_x, r.resolution_y, r.resolution_percentage = width, height, 100
    r.fps, r.fps_base = fps, 1.0
    sc.eevee.taa_render_samples = samples
    sc.eevee.use_shadows = True
    sc.eevee.shadow_ray_count = 2
    sc.eevee.shadow_step_count = 4
    # 关掉快速 GI（屏幕空间的地平线扫描）：赛璐璐要的是「不受遮挡的平环境光 + 方向光的投影」，
    # 阴影只来自灯的阴影贴图。开着的话，画面里任何发光/遮挡面（比如天穹）都会压暗或提亮
    # 附近的表面，环境光就不再等于 World 的设定值（实测夜晚校准板：有天穹 0.07、无天穹 0.15）。
    sc.eevee.use_fast_gi = False
    sc.view_settings.view_transform = view_transform
    sc.view_settings.look = look
    sc.view_settings.exposure = exposure
    r.use_motion_blur = motion_blur
    r.motion_blur_shutter = shutter
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGB"
    r.image_settings.color_depth = "8"
    r.image_settings.compression = 50
    r.use_compositing = True
    r.use_file_extension = True
    sc.frame_start = sc.frame_end = sc.frame_current = 1
    return sc


def set_range(first, last):
    sc = scene()
    sc.frame_start, sc.frame_end = first, last
    sc.frame_current = first


# ---------------------------------------------------------------------------
# 集合与对象
# ---------------------------------------------------------------------------

def coll(name, parent=None):
    """取或建集合；parent 为空时挂到场景根。"""
    existing = bpy.data.collections.get(name)
    if existing is not None:
        return existing
    c = bpy.data.collections.new(name)
    (parent or scene().collection).children.link(c)
    return c


def link(ob, c):
    c.objects.link(ob)
    return ob


def mesh_obj(name, verts, faces, c=None, mat=None, smooth=False, loc=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    me.update()
    if smooth:
        shade_smooth(me)
    if mat is not None:
        me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    ob.location = loc
    return link(ob, c or scene().collection)


def _finish_bmesh(name, bm, loc, rot, c, mat, smooth):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        shade_smooth(me)
    if mat is not None:
        me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    ob.location = loc
    if rot is not None:
        ob.rotation_euler = rot
    return link(ob, c or scene().collection)


def shade_smooth(me):
    if hasattr(me, "shade_smooth"):
        me.shade_smooth()
    else:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    return me


def shade_flat(me):
    if hasattr(me, "shade_flat"):
        me.shade_flat()
    else:
        me.polygons.foreach_set("use_smooth", [False] * len(me.polygons))
    return me


def box(name, size, loc=(0, 0, 0), rot=None, c=None, mat=None):
    """轴对齐长方体，原点在体心。"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    return _finish_bmesh(name, bm, loc, rot, c, mat, False)


def plane(name, size, loc=(0, 0, 0), rot=None, c=None, mat=None):
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
    bmesh.ops.scale(bm, vec=(size[0], size[1], 1.0), verts=bm.verts)
    return _finish_bmesh(name, bm, loc, rot, c, mat, False)


def grid(name, nx, ny, size, loc=(0, 0, 0), rot=None, c=None, mat=None):
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=nx, y_segments=ny, size=0.5)
    bmesh.ops.scale(bm, vec=(size[0], size[1], 1.0), verts=bm.verts)
    return _finish_bmesh(name, bm, loc, rot, c, mat, True)


def uv_sphere(name, radius, loc=(0, 0, 0), seg=24, rings=16, c=None, mat=None, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=radius)
    return _finish_bmesh(name, bm, loc, None, c, mat, smooth)


def cylinder(name, radius, depth, loc=(0, 0, 0), rot=None, seg=24, c=None, mat=None,
             radius_top=None, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg,
                          radius1=radius, radius2=radius if radius_top is None else radius_top,
                          depth=depth)
    return _finish_bmesh(name, bm, loc, rot, c, mat, smooth)


def empty(name, loc=(0, 0, 0), c=None, kind="PLAIN_AXES", size=0.2):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_type = kind
    ob.empty_display_size = size
    ob.location = loc
    return link(ob, c or scene().collection)


def parent(child, par):
    """设父子关系并保持子对象当前的世界变换。"""
    child.parent = par
    child.matrix_parent_inverse = par.matrix_world.inverted()
    return child


def instance(name, source, loc=(0, 0, 0), rot=None, scale=None, c=None):
    """共享同一份网格数据的另一个对象（用于重复的道具）。"""
    ob = bpy.data.objects.new(name, source.data)
    ob.location = loc
    if rot is not None:
        ob.rotation_euler = rot
    if scale is not None:
        ob.scale = scale if hasattr(scale, "__len__") else (scale, scale, scale)
    return link(ob, c or scene().collection)


def add_solidify(ob, thickness, offset=1.0, mat_offset=0, rim_mat_offset=0, even=True):
    mod = ob.modifiers.new("solidify", "SOLIDIFY")
    mod.thickness = thickness
    mod.offset = offset
    mod.use_even_offset = even
    mod.use_quality_normals = True
    mod.use_rim = True
    mod.material_offset = mat_offset
    mod.material_offset_rim = rim_mat_offset
    return mod


def add_bevel(ob, width, segments=2):
    mod = ob.modifiers.new("bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    return mod


def add_subsurf(ob, levels=2, render_levels=None):
    mod = ob.modifiers.new("subsurf", "SUBSURF")
    mod.levels = levels
    mod.render_levels = levels if render_levels is None else render_levels
    return mod


# ---------------------------------------------------------------------------
# 变换数学
# ---------------------------------------------------------------------------

def look_rotation(from_pos, to_pos, roll=0.0):
    """让 -Z 朝向目标、+Y 朝上的旋转（相机惯例），roll 为绕视轴的额外滚转（弧度）。"""
    d = Vector(to_pos) - Vector(from_pos)
    if d.length < 1e-9:
        return Quaternion((1.0, 0.0, 0.0, 0.0))
    q = d.normalized().to_track_quat("-Z", "Y")
    if roll:
        q = q @ Quaternion((0.0, 0.0, 1.0), roll)
    return q


def aim(ob, target, roll=0.0):
    ob.rotation_mode = "QUATERNION"
    ob.rotation_quaternion = look_rotation(ob.location, target, roll)
    return ob


def sun_rotation(toward_sun):
    """太阳灯沿本地 -Z 发光；给定「指向太阳」的方向，返回灯的旋转。"""
    return (-Vector(toward_sun).normalized()).to_track_quat("-Z", "Y")


# ---------------------------------------------------------------------------
# 关键帧与驱动
#
# Python 的 keyframe_insert 不认「用户偏好」里的新关键帧插值方式（实测默认一律 BEZIER），
# 所以插值在这里显式控制：插入后把该帧的关键帧设成指定类型。
# with interp("CONSTANT"): ... 用来临时改默认值（切镜头瞬间换天、换灯）。
# ---------------------------------------------------------------------------

_DEFAULT_INTERP = "LINEAR"


@contextmanager
def interp(kind):
    global _DEFAULT_INTERP
    old = _DEFAULT_INTERP
    _DEFAULT_INTERP = kind
    try:
        yield
    finally:
        _DEFAULT_INTERP = old


def default_interp():
    return _DEFAULT_INTERP


def fcurves_of(id_block):
    """数据块上属于它自己的 F 曲线（4.4+ 分层动作结构）。

    一个动作可以有多个槽（例如物体的旋转和它形态键的 eval_time 住在同一个动作里）。
    这里只取该数据块自己那个槽的曲线：按整个动作遍历的话，给物体打关键帧时
    会把形态键的时间曲线插值也一起改掉（实测：折叠进度因此走样）。
    """
    ad = getattr(id_block, "animation_data", None)
    if ad is None or ad.action is None:
        return []
    action = ad.action
    bags = [bag for layer in action.layers for strip in layer.strips for bag in strip.channelbags]
    if bags:
        slot = getattr(ad, "action_slot", None)
        own = [bag for bag in bags if slot is not None and bag.slot_handle == slot.handle]
        return [fc for bag in own for fc in bag.fcurves]
    legacy = getattr(action, "fcurves", None)
    return list(legacy) if legacy is not None else []


def set_interp(id_block, frame, kind):
    """把 id_block 上 frame 处的全部关键帧设成 kind 插值。返回改动的关键帧数。

    关键帧按帧号升序插入，所以新插的帧在各曲线的末尾，只看尾部、不整表扫描。
    """
    n = 0
    for fc in fcurves_of(id_block):
        for kp in reversed(fc.keyframe_points):
            if abs(kp.co[0] - frame) < 1e-4:
                kp.interpolation = kind
                n += 1
                break
            if kp.co[0] < frame - 1e-4:
                break
    return n


def key(id_block, data_path, frame, index=-1, group=""):
    id_block.keyframe_insert(data_path, frame=frame, index=index, group=group)
    set_interp(id_block, frame, _DEFAULT_INTERP)


def key_socket(socket, frame, value=None):
    """给节点插口的默认值打关键帧；给了 value 就先赋值。"""
    if value is not None:
        socket.default_value = value
    socket.keyframe_insert("default_value", frame=frame)
    set_interp(socket.id_data, frame, _DEFAULT_INTERP)


def key_transform(ob, frame, loc=None, rot=None, scale=None):
    """同一帧上打位置/旋转/缩放；rot 可为 Euler（弧度）、四元数或 4 元组（视为四元数）。"""
    if loc is not None:
        ob.location = loc
        ob.keyframe_insert("location", frame=frame)
    if rot is not None:
        if isinstance(rot, Euler):
            ob.rotation_mode = "XYZ"
            ob.rotation_euler = rot
            ob.keyframe_insert("rotation_euler", frame=frame)
        else:
            ob.rotation_mode = "QUATERNION"
            ob.rotation_quaternion = rot
            ob.keyframe_insert("rotation_quaternion", frame=frame)
    if scale is not None:
        ob.scale = scale
        ob.keyframe_insert("scale", frame=frame)
    set_interp(ob, frame, _DEFAULT_INTERP)


def set_euler(ob, x=0.0, y=0.0, z=0.0):
    ob.rotation_mode = "XYZ"
    ob.rotation_euler = (x, y, z)
    return ob


def add_driver(id_block, data_path, expression, index=-1, variables=()):
    """variables: [(名字, 目标数据块, 目标数据路径)]，表达式里按名字引用。"""
    fc = id_block.driver_add(data_path) if index < 0 else id_block.driver_add(data_path, index)
    drv = fc.driver
    drv.type = "SCRIPTED"
    for name, target, path in variables:
        var = drv.variables.new()
        var.name = name
        var.type = "SINGLE_PROP"
        var.targets[0].id = target
        var.targets[0].data_path = path
    drv.expression = expression
    return fc


def cut(frame, cam, name):
    """在 frame 处切到相机 cam（时间线标记绑定相机）。"""
    sc = scene()
    for m in sc.timeline_markers:
        if m.frame == frame:
            sc.timeline_markers.remove(m)
    m = sc.timeline_markers.new(name, frame=frame)
    m.camera = cam
    return m


# ---------------------------------------------------------------------------
# 缓动与路径
# ---------------------------------------------------------------------------

def clamp01(x):
    return 0.0 if x < 0.0 else (1.0 if x > 1.0 else x)


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(x):
    x = clamp01(x)
    return x * x * (3.0 - 2.0 * x)


def smootherstep(x):
    x = clamp01(x)
    return x * x * x * (x * (x * 6.0 - 15.0) + 10.0)


def ease_out_cubic(x):
    x = clamp01(x)
    return 1.0 - (1.0 - x) ** 3


def ease_in_cubic(x):
    x = clamp01(x)
    return x ** 3


def ease_in_out_cubic(x):
    x = clamp01(x)
    return 4.0 * x ** 3 if x < 0.5 else 1.0 - (-2.0 * x + 2.0) ** 3 / 2.0


def ease_out_back(x, s=1.70158):
    x = clamp01(x)
    return 1.0 + (s + 1.0) * (x - 1.0) ** 3 + s * (x - 1.0) ** 2


def span(t, a, b, ease=smoothstep):
    """t 在 [a, b] 内按 ease 映射到 [0, 1]，区间外取端值。"""
    if b <= a:
        return 1.0 if t >= b else 0.0
    return ease((t - a) / (b - a))


def mix_vec(a, b, t):
    return Vector(a).lerp(Vector(b), t)


def catmull_rom(points, u, closed=False):
    """过控制点的 Catmull-Rom 样条，u ∈ [0, 1] 均匀参数化（按段号，不按弧长）。"""
    pts = [Vector(p) for p in points]
    n = len(pts)
    if n == 1:
        return pts[0].copy()
    segs = n if closed else n - 1
    u = clamp01(u) * segs
    i = min(int(u), segs - 1)
    f = u - i

    def at(k):
        if closed:
            return pts[k % n]
        return pts[max(0, min(n - 1, k))]

    p0, p1, p2, p3 = at(i - 1), at(i), at(i + 1), at(i + 2)
    return 0.5 * ((2.0 * p1) + (-p0 + p2) * f
                  + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * f * f
                  + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * f * f * f)


def path_by_arclength(points, samples=200):
    """把样条重参数化成「按弧长取点」的函数：返回 f(s)，s ∈ [0, 1]。"""
    table = [catmull_rom(points, i / samples) for i in range(samples + 1)]
    cum = [0.0]
    for i in range(1, len(table)):
        cum.append(cum[-1] + (table[i] - table[i - 1]).length)
    total = cum[-1] if cum[-1] > 0 else 1.0

    def at(s):
        target = clamp01(s) * total
        lo, hi = 0, len(cum) - 1
        while lo < hi - 1:
            mid = (lo + hi) // 2
            if cum[mid] <= target:
                lo = mid
            else:
                hi = mid
        seg = cum[hi] - cum[lo]
        f = 0.0 if seg <= 1e-12 else (target - cum[lo]) / seg
        return table[lo].lerp(table[hi], f)

    return at


def fbm1(t, seed=0.0, octaves=3):
    """一维平滑噪声（正弦叠加），用于手持抖动、微风一类「有生命感」的小扰动。输出约在 [-1, 1]。"""
    v = 0.0
    amp, freq = 1.0, 1.0
    norm = 0.0
    for o in range(octaves):
        v += amp * math.sin(t * freq * 2.399 + seed * 12.9898 + o * 4.1414) \
            * math.cos(t * freq * 1.371 + seed * 7.233 + o * 2.7182)
        norm += amp
        amp *= 0.5
        freq *= 2.07
    return v / norm


def deg(a):
    return math.radians(a)


def color(hex_or_rgb):
    """'#rrggbb' / '#rrggbbaa'，或 0~1 的 sRGB (r, g, b[, a]) → 线性空间 RGBA 四元组。

    元组也按 sRGB 解释：已经是线性的值不要再传进来（会被多转一次）。
    """
    if isinstance(hex_or_rgb, str):
        s = hex_or_rgb.lstrip("#")
        vals = [int(s[i:i + 2], 16) / 255.0 for i in range(0, len(s), 2)]
    else:
        vals = list(hex_or_rgb)
    while len(vals) < 3:
        vals.append(0.0)
    lin = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in vals[:3]]
    alpha = vals[3] if len(vals) > 3 else 1.0
    return (lin[0], lin[1], lin[2], alpha)


def hex_of(rgba):
    """color() 的逆：线性 RGBA（比如色标上读回来的颜色）→ '#rrggbb'，好再喂回 color() / cel.key_look。"""
    def enc(v):
        v = 12.92 * v if v <= 0.0031308 else 1.055 * v ** (1.0 / 2.4) - 0.055
        return max(0, min(255, round(v * 255)))

    return "#%02x%02x%02x" % tuple(enc(max(0.0, min(1.0, c))) for c in rgba[:3])


def scale_rgb(rgb, k):
    return (rgb[0] * k, rgb[1] * k, rgb[2] * k, rgb[3] if len(rgb) > 3 else 1.0)


def tint(rgb, t):
    """按分量相乘（调色用）：rgb 为 RGBA，t 为 3 分量系数。"""
    return (rgb[0] * t[0], rgb[1] * t[1], rgb[2] * t[2], rgb[3] if len(rgb) > 3 else 1.0)
