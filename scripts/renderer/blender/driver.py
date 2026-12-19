"""代码成片的固定渲染驱动（P4-A）：读一份 BlenderJob JSON，建场景、逐帧渲染 PNG。

调用（由应用服务层拉起的唯一形态）：

  blender --background --factory-startup --python-exit-code 1 --python driver.py -- <job.json> <帧目录>

红线：本文件是**仓库固定的载荷**，只消费经过 Zod 校验的作业数据——不读合同、不识预设 id、
不 import 用户代码、不拼 shell。作业里的每个数都已在 `src/lib/codefilm/blender-job.ts`
解析完（预设展开、度→弧度、动作参数合并），这里不做任何默认值回退。

产物：`<帧目录>/f_%04d.png`；旁边写 `progress.json`（每 5 帧）、`done.json` 或 `failed.json`。
退出码：0 = 全部帧已写出；非 0 = 失败（失败原因同时写 failed.json）。
"""

import json
import math
import os
import sys
import time
import traceback

import bpy
from mathutils import Euler, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from engine import cel, core, post, sky, character as character_engine  # noqa: E402  （payload 内的相对包，与技能同源）


def _palette_thresholds(job):
    """赛璐璐分界阈值：配色给了就用，否则由环境光读数与最强灯推算（引擎的读数模型）。"""
    palette = job["palette"]
    ambient = cel.luminance(palette["ambientColor"] if "ambientColor" in palette else job["sky"]["ambientColor"])
    ambient_reading = ambient * float(job["sky"]["ambientStrength"])
    strongest = max((light["strength"] for light in job["lights"]), default=0.5)
    lit_default, deep_default = cel.thresholds(ambient_reading, sun=strongest)
    t_lit = palette["tLit"] if palette["tLit"] is not None else lit_default
    t_deep = palette["tDeep"] if palette["tDeep"] is not None else deep_default
    return float(t_lit), float(t_deep)


def _material(cache, name, color, shadow, t_lit, t_deep, flat=False):
    """按颜色缓存赛璐璐材质（同色的场景件共用一份，减少节点编译时间）。"""
    key = (name, color, shadow, flat)
    if key in cache:
        return cache[key]
    if flat:
        mat = cel.flat_material(name, color)
    else:
        mat, _ctl = cel.cel_material(
            name,
            color,
            shadow=shadow,
            t_lit=t_lit,
            t_deep=t_deep,
            facet=cel.FACET_AOV,
        )
    cache[key] = mat
    return mat


def build_set(job, coll_set, cache, t_lit, t_deep):
    """静态场景件：盒子 / 平面 / 网格 / 球 / 圆柱。"""
    for piece in job["sets"]:
        kind = piece["kind"]
        size = piece["size"]
        rot = tuple(piece["rotation"])
        mat = _material(cache, f"set_{piece['id']}", piece["color"], piece.get("shadowColor"), t_lit, t_deep, piece["flat"])
        loc = tuple(piece["position"])
        if kind == "box":
            ob = core.box(piece["id"], (size[0], size[1], size[2]), loc, rot=rot or None, c=coll_set, mat=mat)
        elif kind == "plane":
            ob = core.plane(piece["id"], (size[0], size[1]), loc, rot=rot or None, c=coll_set, mat=mat)
        elif kind == "grid":
            ob = core.plane(piece["id"], (size[0], size[1]), loc, rot=rot or None, c=coll_set, mat=mat)
        elif kind == "sphere":
            ob = core.uv_sphere(piece["id"], size[0], loc, c=coll_set, mat=mat)
        else:  # cylinder
            ob = core.cylinder(piece["id"], size[0], size[2] if size[2] > 0 else size[1], loc, rot=rot or None, c=coll_set, mat=mat)
        ob.visible_shadow = bool(piece["castShadow"])
        if piece["smooth"]:
            core.shade_smooth(ob.data)


def build_prop(prop, coll_prop, cache, t_lit, t_deep):
    """可动道具：`sheet`（两片纸板沿书脊合拢）或 `box`（整块盒子）。返回 (root, 可折叠的子片或 None)。"""
    size = float(prop["size"])
    color = prop["color"]
    shadow = prop.get("shadowColor")
    mat = _material(cache, f"prop_{prop['id']}", color, shadow, t_lit, t_deep)
    root = core.empty(f"prop_{prop['id']}", tuple(prop["position"]), coll_prop, size=0.1 * size)
    root.rotation_mode = "XYZ"
    root.rotation_euler = Euler(tuple(prop["rotation"]), "XYZ")
    if prop["kind"] == "box":
        core.box(f"{prop['id']}_body", (size, size, size), (0, 0, 0), c=coll_prop, mat=mat).parent = root
        return root, None
    # sheet：左片固定、右片沿书脊（x=0 的 Y 轴）合拢。
    # 右片整体抬高一点当作「纸厚」：折满 180° 时两片会共面，零厚度会 z-fighting
    # （实测：整张纸在某一帧渲成半透明的鬼影）。
    half = size / 2.0
    thickness = 0.0015 * size
    left = [(-half, -half, 0.0), (0.0, -half, 0.0), (0.0, half, 0.0), (-half, half, 0.0)]
    right = [
        (0.0, -half, thickness),
        (half, -half, thickness),
        (half, half, thickness),
        (0.0, half, thickness),
    ]
    left_ob = core.mesh_obj(f"{prop['id']}_left", left, [(0, 1, 2, 3)], c=coll_prop, mat=mat)
    right_ob = core.mesh_obj(f"{prop['id']}_right", right, [(0, 1, 2, 3)], c=coll_prop, mat=mat)
    left_ob.parent = root
    right_ob.parent = root
    right_ob.rotation_mode = "XYZ"
    return root, right_ob


def animate_prop(prop, root, foldable, frames, fps):
    """逐帧烘焙动作（叠加）：hover / drift 改 root 位移，fold 改右片的合拢角。"""
    base = Vector(tuple(prop["position"]))
    actions = prop["actions"]
    fold_action = next((a for a in actions if a["id"] == "fold"), None)
    for f in range(1, frames + 1):
        t = (f - 1) / fps
        offset = Vector((0.0, 0.0, 0.0))
        for action in actions:
            params = action["params"]
            if action["id"] == "hover":
                rate = float(params.get("rate", 0.35))
                offset += Vector(
                    (
                        float(params.get("sway", 0.0)) * math.sin(2.0 * math.pi * rate * t + 0.7),
                        0.0,
                        float(params.get("amplitude", 0.0)) * math.sin(2.0 * math.pi * rate * t),
                    )
                )
            elif action["id"] == "drift":
                u = core.clamp01(t / max(1e-6, action["duration"]))
                e = core.smootherstep(u)
                offset += Vector((float(params.get("distance", 0.0)) * e, 0.0, float(params.get("lift", 0.0)) * e))
        root.location = base + offset
        root.keyframe_insert("location", frame=f)
        if fold_action is not None and foldable is not None:
            u = core.clamp01(t / max(1e-6, fold_action["duration"]))
            angle = math.radians(float(fold_action["params"].get("angle", 180.0))) * core.smootherstep(u)
            foldable.rotation_euler = (0.0, -angle, 0.0)
            foldable.keyframe_insert("rotation_euler", frame=f)


def build_lights(job, coll_env):
    for i, light in enumerate(job["lights"]):
        cel.make_sun(
            f"light_{i}",
            Vector(tuple(light["direction"])),
            strength=float(light["strength"]),
            col=light["color"],
            angle_deg=float(light["angleDeg"]),
            c=coll_env,
            key_light=bool(light["keyLight"]),
        )


def build_sky(job, coll_env):
    spec = job["sky"]
    sun_dir = spec["sunDir"]
    sky.make_sky(
        "sky",
        (spec["ambientColor"], float(spec["ambientStrength"])),
        ground=spec["ground"],
        horizon=spec["horizon"],
        low=spec["low"],
        mid=spec["mid"],
        zenith=spec["zenith"],
        sun_dir=(sun_dir["x"], sun_dir["y"], sun_dir["z"]),
        sun_color=spec["sunColor"],
        sun_strength=float(spec["sunStrength"]),
        sun_size_deg=1.5,
        glow_color=spec["glowColor"],
        glow_strength=float(spec["glowStrength"]),
        glow_exp=float(spec["glowExp"]),
        stars=float(spec["stars"]),
        star_scale=float(spec["starScale"]),
        strength=float(spec["strength"]),
        radius=6000.0,
        c=coll_env,
    )


def _clamp_camera(job, loc):
    """机位安全边界：把相机钳在预设给的盒子里 —— pull 退到后墙就停，
    不会穿出墙外只拍到整片墙面。没有 bounds 的预设（开阔场景）不钳制。"""
    bounds = job["camera"].get("bounds")
    if not bounds:
        return loc
    lo, hi = bounds["min"], bounds["max"]
    return Vector(
        (
            min(max(loc.x, lo[0]), hi[0]),
            min(max(loc.y, lo[1]), hi[1]),
            min(max(loc.z, lo[2]), hi[2]),
        )
    )


def build_camera(job):
    cam_spec = job["camera"]
    fstop = cam_spec["fstop"]
    cam = anim_camera(lens=float(cam_spec["lens"]), fstop=fstop)
    loc = _clamp_camera(job, Vector(tuple(cam_spec["position"])))
    cam.location = tuple(loc)
    core.aim(cam, tuple(cam_spec["target"]))
    if fstop is not None:
        distance = (Vector(tuple(cam_spec["target"])) - loc).length
        cam.data.dof.focus_distance = max(0.1, distance)
    return cam


def anim_camera(lens, fstop):
    """相机：焦距与光圈来自作业；景深对焦到注视点（服务端已算好距离，这里只摆）。"""
    from engine import anim  # 局部 import：只有相机这一步需要

    return anim.make_camera("shot_cam", lens, fstop, clip_end=12000.0, c=core.coll("cam"))


def apply_composition(job, cam):
    """构图模板（L3）：把主体从画面正中挪到模板要求的位置（改机位与注视点，不裁画）。
    rule_of_thirds = 主体落在右三分线；low_angle = 机位压低仰拍；over_shoulder = 侧后方越过肩膀。
    返回生效后的注视点 —— 运镜要继承它（否则 push 会把构图偏移丢掉）。"""
    target = Vector(tuple(job["camera"]["target"]))
    kind = job["camera"].get("composition")
    if not kind:
        return target
    loc = cam.location.copy()
    if kind == "rule_of_thirds":
        target.x += 0.18
        loc.x += 0.18
    elif kind == "low_angle":
        loc.z = max(0.15, loc.z - 0.4)
        target.z -= 0.12
    elif kind == "over_shoulder":
        loc.x += 0.5
        target.x -= 0.08
    elif kind == "symmetry":
        # 对称居中：主体回到画面中轴（不额外偏移），仅轻微拉平视线。
        target.x = 0.0
        loc.x = 0.0
    elif kind == "diagonal":
        # 对角线构图：主体偏向一角，机位反向错开形成对角张力。
        # z 余量保持为正（旧值 target.z -= 0.08 会把双角色头顶压出画幅上缘）。
        target.x += 0.28
        target.z += 0.02
        loc.x -= 0.12
        loc.z += 0.02
    cam.location = _clamp_camera(job, loc)
    core.aim(cam, tuple(target))
    return target


def _subject_head_z(job):
    """角色头顶高度（最高角色的 90%）：push 推进时抬头用；没有角色返回 None。"""
    heights = []
    for character in job.get("characters", []):
        body = character.get("body")
        if body:
            heights.append(float(body["height"]))
    if not heights:
        return None
    return max(heights) * 0.9


def _ease(t):
    """缓入缓出（3t^2-2t^3）：运镜的默认时间曲线。"""
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def animate_camera_move(job, cam, total, fps, target=None):
    """按运镜参数烘焙相机（L3）：push/pull/dolly 移动机位，pan/tilt 旋转，handheld 抖动。
    所有位移相对作业给定的初始机位，缓入缓出；时长缺省已由服务端补成镜头时长。
    `target` 是构图之后的生效注视点（缺省用作业里的原始 target）。

    push 额外做一个**抬头**：推进时画幅覆盖变小，注视点按 t 抬向角色头部，
    否则推到末端只剩躯干、头从顶边出去（人物全景下默认 0.6m 就会发生）。"""
    move = job["camera"].get("move")
    if not move:
        return
    kind = move["id"]
    params = move["params"]
    seconds = float(move["duration"])
    frames = max(1, int(round(seconds * fps)))
    base_loc = cam.location.copy()
    base_rot = cam.rotation_euler.copy()
    base_target = Vector(tuple(job["camera"]["target"])) if target is None else Vector(tuple(target))
    forward = (base_target - base_loc).normalized()
    head_z = _subject_head_z(job) if kind == "push" else None
    for frame in range(1, min(total, frames) + 1):
        t = _ease((frame - 1) / max(1, frames))
        loc = base_loc.copy()
        rot = base_rot.copy()
        if kind == "push":
            loc = base_loc + forward * float(params["distance"]) * t
        elif kind == "pull":
            loc = base_loc - forward * float(params["distance"]) * t
        elif kind == "dolly":
            side = forward.cross(Vector((0, 0, 1))).normalized()
            loc = base_loc + side * float(params["distance"]) * t + Vector((0, 0, float(params["height"]) * t))
        elif kind == "pan":
            angle = math.radians(float(params["angle"])) * t
            rel = base_loc - base_target
            ca, sa = math.cos(angle), math.sin(angle)
            loc = base_target + Vector((rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca, rel.z))
        elif kind == "tilt":
            rot = (base_rot.x + math.radians(float(params["angle"])) * t, base_rot.y, base_rot.z)
        elif kind == "handheld":
            amp = float(params["amplitude"])
            rate = float(params["rate"])
            phase = 2 * math.pi * rate * (frame - 1) / fps
            loc = base_loc + Vector((math.sin(phase) * amp, math.cos(phase * 1.3) * amp * 0.6, 0))
        elif kind == "orbit":
            # 环绕：绕目标水平转动，始终朝向目标。
            angle = math.radians(float(params["angle"])) * t
            rel = base_loc - base_target
            ca, sa = math.cos(angle), math.sin(angle)
            loc = base_target + Vector((rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca, rel.z))
        elif kind == "crane":
            # 升降：机位与注视点同步抬升/下降。
            dz = float(params["height"]) * t
            loc = base_loc + Vector((0, 0, dz))
        elif kind == "truck":
            # 横移：机位与注视点同向侧移（平移镜头，不改变朝向）。
            side = forward.cross(Vector((0, 0, 1))).normalized()
            loc = base_loc + side * float(params["distance"]) * t
        cam.location = _clamp_camera(job, loc)
        if head_z is not None:
            # push 抬头：注视点 z 从原目标抬到头顶，末端成为胸像/面部特写。
            core.aim(cam, (base_target.x, base_target.y, base_target.z + (head_z - base_target.z) * t))
        elif kind in ("crane", "truck"):
            # 平移类运镜：注视点跟着机位同向移动，保持构图不漂移。
            move_target = base_target.copy()
            if kind == "crane":
                move_target.z += float(params["height"]) * t
            else:
                side = forward.cross(Vector((0, 0, 1))).normalized()
                move_target = base_target + side * float(params["distance"]) * t
            core.aim(cam, tuple(move_target))
        elif kind in ("orbit", "pan"):
            core.aim(cam, tuple(base_target))
        else:
            cam.rotation_euler = rot
        cam.keyframe_insert("location", frame=frame)
        cam.keyframe_insert("rotation_euler", frame=frame)


def make_line_noise(size=256, seed=7):
    """确定性噪声（干笔质感用）：随机数种子固定，同一作业每次渲染一致。"""
    import random
    rng = random.Random(seed)
    img = bpy.data.images.new("line_noise", width=size, height=size, alpha=False)
    px = []
    for _ in range(size * size):
        v = 0.55 + rng.random() * 0.45
        px.extend((v, v, v, 1.0))
    img.pixels = px
    img.pack()
    return img


def render_frames(job, frames_dir, out_marker):
    sc = core.scene()
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_depth = "8"
    sc.render.image_settings.compression = 15
    total = int(job["frames"])
    started = time.time()
    for i in range(1, total + 1):
        sc.frame_set(i)
        sc.render.filepath = os.path.join(frames_dir, f"f_{i:04d}.png")
        bpy.ops.render.render(write_still=True)
        if i % 5 == 0 or i == total:
            with open(os.path.join(out_marker, "progress.json"), "w", encoding="utf-8") as fh:
                json.dump({"done": i, "total": total, "elapsed": round(time.time() - started, 2)}, fh)
    return total, time.time() - started


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(argv) < 2:
        raise SystemExit("用法：blender --background --python driver.py -- <job.json> <帧目录>")
    job_path, frames_dir = argv[0], argv[1]
    out_marker = os.path.dirname(os.path.abspath(frames_dir))
    os.makedirs(frames_dir, exist_ok=True)
    with open(job_path, encoding="utf-8") as fh:
        job = json.load(fh)
    try:
        core.clear_all()
        cel.ensure_facet_aov()
        sc = core.setup_render(int(job["size"][0]), int(job["size"][1]), fps=int(job["fps"]),
                               samples=int(job["samples"]), view_transform="Standard")
        sc.frame_start, sc.frame_end = 1, int(job["frames"])
        coll_set, coll_prop, coll_env = core.coll("set"), core.coll("props"), core.coll("env")
        t_lit, t_deep = _palette_thresholds(job)
        build_sky(job, coll_env)
        build_lights(job, coll_env)
        build_set(job, coll_set, {}, t_lit, t_deep)
        cache = {}
        for prop in job["props"]:
            root, foldable = build_prop(prop, coll_prop, cache, t_lit, t_deep)
            if prop["actions"]:
                animate_prop(prop, root, foldable, int(job["frames"]), int(job["fps"]))
        # 参数化角色（P4-D / L2）：按固定骨架搭建，动作参数已由服务端合并默认值。
        # 有 modelRef 时走 VRM 导入路径（向后兼容：无 modelRef 保持原路径）。
        for ci, character in enumerate(job.get("characters", [])):
            if character.get("modelRef"):
                from engine import vrm_character
                parts = vrm_character.import_vrm_character(character, coll_prop)
            else:
                parts = character_engine.build_character(character, coll_prop, t_lit, t_deep)
            # 合同暂未带站位：多角色按索引横向错开（同一镜头里的两个人不重叠）。
            anchor = parts.get("rig") or parts.get("root")
            anchor.location.x = (ci - (len(job["characters"]) - 1) / 2) * 1.0
            if character["actions"]:
                if character.get("modelRef"):
                    from engine import vrm_character
                    vrm_character.animate_vrm_character(character, parts, int(job["frames"]), int(job["fps"]))
                else:
                    character_engine.animate_character(character, parts, int(job["frames"]), int(job["fps"]))
        sc.camera = build_camera(job)
        aim_target = apply_composition(job, sc.camera)
        animate_camera_move(job, sc.camera, int(job["frames"]), int(job["fps"]), aim_target)
        bloom = job["bloom"]
        line_quality = job.get("lineQuality")
        outline = job["outline"]
        outline_width = float(outline["width"])
        opacity = float(outline.get("opacity", 1.0))
        taper = float(outline.get("taper", 0.0))
        jitter = float(outline.get("jitter", 0.0))
        if line_quality == "enhanced":
            # enhanced 档：Freestyle 墨线（方向性/曲率线宽 + 抖动），关闭 Sobel；默认档保持原路径不变。
            from engine import freestyle as freestyle_engine
            post_ctl = post.setup_post(
                bloom=None if bloom is None else (bloom["threshold"], bloom["strength"], bloom["size"], bloom["quality"]),
                outline=None,
            )
            freestyle_engine.setup_freestyle(
                width_px=outline_width,
                color=outline["color"],
                opacity=opacity,
                taper=taper,
                jitter=jitter,
            )
        else:
            post_ctl = post.setup_post(
                bloom=None if bloom is None else (bloom["threshold"], bloom["strength"], bloom["size"], bloom["quality"]),
                outline=dict(width_px=outline_width, color=outline["color"], opacity=opacity),
                # 干笔质感（sketch：opacity<1）与线量抖动（jitter>0）共用同一张确定性噪声图；
                # 漫画档（width≥3 / jitter>0）只吃抖动、不改墨色（post.py 按 opacity 判断干笔）。
                line_texture=make_line_noise(64) if (opacity < 1.0 or jitter > 0.0) else None,
                # 线压感只挂显式样式档（漫画 width≥3 / 速写 opacity<1）；干净档保持原成本。
                line_pressure=outline_width >= 3 or opacity < 1.0,
                taper=taper,
                jitter=jitter,
            )
            # 画面表现：墨线深浅逐帧极轻呼吸（确定性、可复现）。
            post.boil_lines(post_ctl, int(job["frames"]))
        total, elapsed = render_frames(job, frames_dir, out_marker)
        with open(os.path.join(out_marker, "done.json"), "w", encoding="utf-8") as fh:
            json.dump({"frames": total, "seconds": round(elapsed, 2), "shotId": job["shotId"]}, fh)
    except Exception:  # noqa: BLE001 — 失败必须留可读原因，退出码交给 --python-exit-code
        with open(os.path.join(out_marker, "failed.json"), "w", encoding="utf-8") as fh:
            json.dump({"error": traceback.format_exc()[-4000:]}, fh)
        raise


if __name__ == "__main__":
    main()
