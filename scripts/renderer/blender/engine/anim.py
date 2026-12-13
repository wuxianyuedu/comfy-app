"""相机与逐帧烘焙。

运动一律「逐帧写关键帧」：每个机位、每段飞行都是一个关于时间（秒）的函数，
这里负责把它们烘焙成关键帧。四元数旋转避免欧拉角翻转。
"""

import bisect
import math

import bpy
from mathutils import Euler, Quaternion, Vector

from .core import default_interp, link, scene, seconds_of, set_interp


def timed_path(points):
    """按时间取位置的平滑航线。points = [(秒, x, y, z), …]，按时间升序；返回 位置(秒)，区间外停在端点。

    三次 Hermite，每个控制点处的时间切向量取相邻两点的差商（Catmull-Rom 的时间参数版）。
    所以经过控制点时速度连续：控制点的疏密不匀也不会一顿一顿——
    core.catmull_rom 是按「段号」均匀走的，控制点时间间隔不一样时，每过一点速度都会跳一下。
    """
    ts = [p[0] for p in points]
    ps = [Vector(p[1:]) for p in points]
    n = len(ps)
    slopes = []
    for i in range(n):
        if i == 0:
            slopes.append((ps[1] - ps[0]) / (ts[1] - ts[0]))
        elif i == n - 1:
            slopes.append((ps[-1] - ps[-2]) / (ts[-1] - ts[-2]))
        else:
            slopes.append((ps[i + 1] - ps[i - 1]) / (ts[i + 1] - ts[i - 1]))

    def at(t):
        if t <= ts[0]:
            return ps[0].copy()
        if t >= ts[-1]:
            return ps[-1].copy()
        i = bisect.bisect_right(ts, t) - 1
        h = ts[i + 1] - ts[i]
        s = (t - ts[i]) / h
        s2, s3 = s * s, s * s * s
        return (ps[i] * (2.0 * s3 - 3.0 * s2 + 1.0) + slopes[i] * (h * (s3 - 2.0 * s2 + s))
                + ps[i + 1] * (-2.0 * s3 + 3.0 * s2) + slopes[i + 1] * (h * (s3 - s2)))

    return at


def make_camera(name, lens=35.0, fstop=2.8, focus=None, clip_start=0.02, clip_end=4000.0, c=None):
    """fstop=None 关景深；focus 是对焦对象（给了就跟焦）。"""
    cam = bpy.data.cameras.new(name)
    cam.sensor_fit = "HORIZONTAL"
    cam.sensor_width = 36.0
    cam.lens = lens
    cam.clip_start, cam.clip_end = clip_start, clip_end
    cam.dof.use_dof = fstop is not None
    if fstop is not None:
        cam.dof.aperture_fstop = fstop
    if focus is not None:
        cam.dof.focus_object = focus
    ob = bpy.data.objects.new(name, cam)
    ob.rotation_mode = "QUATERNION"
    return link(ob, c or scene().collection)


def bake(ob, first, last, fn, every=1):
    """逐帧调用 fn(秒)。fn 返回 None（本帧不动）或 (位置, 四元数或 None)。"""
    for f in range(first, last + 1, every):
        r = fn(seconds_of(f))
        if r is None:
            continue
        loc, rot = r
        if loc is not None:
            ob.location = loc
            ob.keyframe_insert("location", frame=f)
        if rot is not None:
            ob.rotation_mode = "QUATERNION"
            ob.rotation_quaternion = rot
            ob.keyframe_insert("rotation_quaternion", frame=f)
        set_interp(ob, f, default_interp())
    return ob


def key_lens(cam_ob, frame, lens=None, fstop=None, focus_distance=None):
    """相机焦距/光圈/对焦距离的关键帧（推拉变焦、移焦）。"""
    data = cam_ob.data
    if lens is not None:
        data.lens = lens
        data.keyframe_insert("lens", frame=frame)
    if fstop is not None:
        data.dof.aperture_fstop = fstop
        data.dof.keyframe_insert("aperture_fstop", frame=frame)
    if focus_distance is not None:
        data.dof.focus_distance = focus_distance
        data.dof.keyframe_insert("focus_distance", frame=frame)
    set_interp(data, frame, default_interp())
    return cam_ob


def wrap_pi(a):
    return (a + math.pi) % (2.0 * math.pi) - math.pi


def heading(path, t, dt=0.02):
    """path 在 t 时刻的航向：返回 (偏航, 俯仰, 水平速度, 速度向量)。偏航 0 = 朝 +X。"""
    v = (Vector(path(t + dt)) - Vector(path(t - dt))) / (2.0 * dt)
    vxy = math.hypot(v.x, v.y)
    return math.atan2(v.y, v.x), math.atan2(v.z, max(vxy, 1e-6)), vxy, v


def flight_rotation(path, t, dt=0.02, max_bank=1.0, gravity=7.0):
    """飞行的朝向：机头沿速度方向，转弯时向内压坡度（向心加速度/重力 决定坡度）。

    dt 同时是「转弯率」的取样窗口（前后各 3 个 dt）。样条航线只在控制点处保证位置和速度连续，
    转弯率在那里会跳，坡度就跟着抖一下（实测 12 米/秒的航线上，控制点处连续两帧各转 10°）。
    飞得快的时候把 dt 放大到 0.06 左右，把跳变平均掉。
    """
    yaw, pitch, vxy, v = heading(path, t, dt)
    if v.length < 1e-4:
        return None
    back = (Vector(path(t)) - Vector(path(t - 3 * dt))) / (3 * dt)
    fwd = (Vector(path(t + 3 * dt)) - Vector(path(t))) / (3 * dt)
    dyaw = wrap_pi(math.atan2(fwd.y, fwd.x) - math.atan2(back.y, back.x)) / (3 * dt)
    bank = max(-max_bank, min(max_bank, -math.atan2(vxy * dyaw, gravity)))
    return Euler((bank, -pitch, yaw), "XYZ").to_quaternion()


def follow_offset(path, t, back=2.0, up=0.6, side=0.0, lag=0.5, lead=0.4, lift=0.0):
    """跟拍：返回 (机位, 注视点)。

    机位落在被摄体后方 back、上方 up、侧向 side（左正右负）；朝向用 lag 秒前的航向，
    所以转弯时机位会「甩」在后面；注视点看向 lead 秒后的位置。
    """
    v = Vector(path(t - lag + 0.05)) - Vector(path(t - lag - 0.05))
    if v.length < 1e-6:
        v = Vector((1.0, 0.0, 0.0))
    yaw = math.atan2(v.y, v.x)
    pitch = math.atan2(v.z, max(math.hypot(v.x, v.y), 1e-6))
    fwd = Vector((math.cos(yaw) * math.cos(pitch), math.sin(yaw) * math.cos(pitch), math.sin(pitch)))
    left = Vector((-math.sin(yaw), math.cos(yaw), 0.0))
    upv = fwd.cross(left).normalized()
    pos = Vector(path(t - lag)) - fwd * back + upv * up + left * side
    return pos, Vector(path(t + lead)) + Vector((0.0, 0.0, lift))
