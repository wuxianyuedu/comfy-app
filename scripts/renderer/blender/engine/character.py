"""参数化角色的构建与动画（P4-D / L2）。

固定骨架 + 身体部件 + 眨眼/口型两个 morph 通道；动作只吃作业里已合并默认值的参数
（walk / idle / wave / sit / turn）。与道具动画同一约定：所有几何都是引擎现搭，
合同只提供数值与 id，不执行用户脚本。

坐标约定与道具一致：+Z 向上（调用方传入的 position 已换成 Blender 坐标），角色脚底在
root 原点、身高沿 +Z。
"""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from engine import cel


def _mat(name, color, t_lit, t_deep):
    mat, _ctl = cel.cel_material(name, color, t_lit=t_lit, t_deep=t_deep)
    return mat


def _ball(name, radius, loc, mat, coll, segments=40):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=segments // 2, radius=radius, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    # 平滑着色：赛璐璐的明暗交界沿法线走，平直着色会让交界沿面片成台阶。
    for poly in obj.data.polygons:
        poly.use_smooth = True
    for c in obj.users_collection:
        c.objects.unlink(obj)
    coll.objects.link(obj)
    return obj


def _box(name, size, loc, mat, coll):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (size[0] * 0.5, size[1] * 0.5, size[2] * 0.5)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    for c in obj.users_collection:
        c.objects.unlink(obj)
    coll.objects.link(obj)
    return obj


def _limb(name, radius, depth, top_loc, mat, coll, taper=0.68):
    """建一根从关节向下垂的锥形肢体：底端（手 / 脚）收细到 0.68R，网格沿本地 -Z
    平移半个长度、原点落在顶端。

    这样动画写 `rotation_euler` 时旋转轴就是肩 / 髋关节，而不是圆柱中心 —— 
    `wave` 抬臂、`walk` / `run` 摆腿才是绕关节转，不是绕中点的跷跷板。
    """
    bpy.ops.mesh.primitive_cone_add(vertices=24, radius1=radius * taper, radius2=radius, depth=depth, location=top_loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.transform(Matrix.Translation((0.0, 0.0, -depth * 0.5)))
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    for c in obj.users_collection:
        c.objects.unlink(obj)
    coll.objects.link(obj)
    return obj


def _spherical_cap(name, center, radius, normal, half_angle, mat, coll, segments=32):
    """在球面上裁一块贴合的曲面补片：几何半径与朝向都跟球面一致，因此不会越出头部轮廓。
    normal 为补片朝向（世界向量）：与 normal 夹角 <= half_angle 的球面区域保留。
    原点移到补片几何中心，方便眨眼等局部缩放动画。
    """
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=segments,
        ring_count=max(8, segments // 2),
        radius=radius,
        location=center,
    )
    obj = bpy.context.active_object
    obj.name = name
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    n = Vector(normal).normalized()
    cos_limit = math.cos(half_angle)
    verts_to_delete = [v for v in bm.verts if v.co.normalized().dot(n) < cos_limit]
    bmesh.ops.delete(bm, geom=verts_to_delete, context="VERTS")
    bmesh.ops.delete(bm, geom=[e for e in bm.edges if not e.link_faces], context="EDGES")
    # 原点挪到补片几何中心（网格顶点反向平移，对象位置前移）
    if len(bm.verts) > 0:
        centroid = sum((v.co for v in bm.verts), Vector((0.0, 0.0, 0.0))) / len(bm.verts)
        for v in bm.verts:
            v.co -= centroid
        obj.location = Vector(center) + centroid
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    for c in obj.users_collection:
        c.objects.unlink(obj)
    coll.objects.link(obj)
    return obj


def build_character(spec, coll, t_lit, t_deep):
    """按作业里的角色规格搭一个人物；返回可动部件句柄（供动画用）。

    骨架是**固定**的：root（脚底）/ spine / neck / head / arm.L / arm.R / leg.L / leg.R，
    部件直接 parent 到对应骨上 —— 不做蒙皮权重，赛璐璐角色靠分段刚体足够。
    """
    height = float(spec["body"]["height"])
    build = float(spec["body"]["build"])
    skin = _mat(f"skin_{spec['id']}", "#f2d5c0", t_lit, t_deep)
    hair_mat = _mat(f"hair_{spec['id']}", spec["hair"]["color"], t_lit, t_deep)
    outfit_mat = _mat(f"outfit_{spec['id']}", spec["outfit"]["color"], t_lit, t_deep)
    eye_mat = _mat(f"iris_{spec['id']}", spec["eyes"]["irisColor"], t_lit, t_deep)
    mouth_mat = _mat(f"mouth_{spec['id']}", "#5a3b2e", t_lit, t_deep)

    head_r = 0.11 * (height / 1.55) * (0.9 + 0.2 * float(spec["head"]["jaw"]))
    head_z = height - head_r
    head_bottom = head_z - head_r
    torso_h = height * 0.34
    torso_w = 0.36 * build
    leg_h = height * 0.46
    arm_h = height * 0.36
    torso_top = leg_h + torso_h
    # 关节位置：肩在躯干上缘略下、髋在躯干底面；四肢原点就落在这里（旋转轴）。
    shoulder_z = leg_h + torso_h * 0.9
    arm_r = 0.05 * build
    leg_r = 0.062 * build
    shoulder_x = torso_w * 0.5 + arm_r * 0.5
    hip_x = torso_w * 0.25

    root = bpy.data.objects.new(f"char_{spec['id']}", None)
    coll.objects.link(root)

    torso = _box(f"{spec['id']}_torso", (torso_w, 0.18 * build, torso_h), (0, 0, leg_h + torso_h * 0.5), outfit_mat, coll)
    # 颈：把躯干顶与头底连起来（两端各压进 0.02）；没有它，头在画面上是悬空的。
    neck_r = 0.04 * (height / 1.55) * max(0.8, build)
    neck = _limb(
        f"{spec['id']}_neck",
        neck_r,
        max(0.02, head_bottom - torso_top + 0.04),
        (0, 0, head_bottom + 0.02),
        skin,
        coll,
        taper=1.0,
    )
    # 肩 / 髋球：盖住肢体与躯干之间的接缝，关节转动时接缝不露缝。
    joints = []
    for side in (-1, 1):
        joints.append(
            _ball(f"{spec['id']}_shoulder_{side}", arm_r * 1.25, (side * shoulder_x, 0, shoulder_z), outfit_mat, coll, segments=16)
        )
        joints.append(_ball(f"{spec['id']}_hip_{side}", leg_r * 1.2, (side * hip_x, 0, leg_h), outfit_mat, coll, segments=16))

    head = _ball(f"{spec['id']}_head", head_r, (0, 0, head_z), skin, coll)
    # 头型：轻微椭圆（横向略窄、纵向略长）。只缩放网格数据、不动对象 scale ——
    # 对象 scale 会把挂在其下的发 / 眼 / 嘴一起缩放。
    head.data.transform(Matrix.Diagonal((0.95, 0.9, 1.05, 1.0)))
    hair = _ball(f"{spec['id']}_hair", head_r * 1.06, (0, 0.01, head_z + head_r * 0.18), hair_mat, coll)
    hair.data.transform(Matrix.Diagonal((0.99, 0.95, 1.05, 1.0)))
    # 发型只做轮廓差异：长发在后脑加一层壳，双马尾在两侧各一个球（随头部一起动）。
    hair_extras = []
    style = spec["hair"]["styleId"]
    if style == "long":
        hair_extras.append(
            _ball(f"{spec['id']}_hair_back", head_r * 0.95, (0, -head_r * 0.72, head_z - head_r * 0.5), hair_mat, coll)
        )
    elif style == "twin_tails":
        for side in (-1, 1):
            hair_extras.append(
                _ball(
                    f"{spec['id']}_tail_{side}",
                    head_r * 0.42,
                    (side * head_r * 1.05, -head_r * 0.3, head_z - head_r * 0.35),
                    hair_mat,
                    coll,
                )
            )

    eye_size = 0.03 * float(spec["eyes"]["size"]) * (height / 1.55)
    sclera_mat = _mat(f"sclera_{spec['id']}", "#f6f3ee", t_lit, t_deep)
    pupil_mat = _mat(f"pupil_{spec['id']}", "#1a1412", t_lit, t_deep)
    eyes = []
    scleras = []
    for side in (-1, 1):
        eye_dir = Vector((side * 0.42, -0.90, -0.04)).normalized()
        # 眼白/虹膜/瞳孔都做成贴合头球面的曲面补片（同球心同半径），
        # 从 3/4 与侧脸看不会越出头部轮廓（避免“护目镜”）。
        sclera = _spherical_cap(
            f"{spec['id']}_sclera_{side}",
            (0, 0, head_z),
            head_r * 1.001,
            eye_dir,
            math.radians(12.0) * float(spec["eyes"]["size"]),
            sclera_mat,
            coll,
            segments=48,
        )
        iris = _spherical_cap(
            f"{spec['id']}_eye_{side}",
            (0, 0, head_z),
            head_r * 1.003,
            eye_dir,
            math.radians(7.0) * float(spec["eyes"]["size"]),
            eye_mat,
            coll,
            segments=48,
        )
        pupil = _spherical_cap(
            f"{spec['id']}_pupil_{side}",
            (0, 0, head_z),
            head_r * 1.004,
            eye_dir,
            math.radians(3.8) * float(spec["eyes"]["size"]),
            pupil_mat,
            coll,
            segments=48,
        )
        # 高光：小亮点，贴在虹膜前方同一球面上。
        hi_dir = Vector((side * 0.36, -0.92, 0.02)).normalized()
        highlight = _spherical_cap(
            f"{spec['id']}_eye_hi_{side}",
            (0, 0, head_z),
            head_r * 1.005,
            hi_dir,
            math.radians(1.8) * float(spec["eyes"]["size"]),
            cel.flat_material(f"eye_hi_{spec['id']}", "#ffffff", strength=1.6),
            coll,
            segments=48,
        )
        highlight.parent = iris
        highlight.matrix_parent_inverse = iris.matrix_world.inverted()
        pupil.parent = iris
        pupil.matrix_parent_inverse = iris.matrix_world.inverted()
        eyes.append(iris)
        eyes.append(sclera)
    mouth = _box(
        f"{spec['id']}_mouth",
        (eye_size * 1.9, 0.01, eye_size * 0.35),
        (0, -head_r * 0.88, head_z - head_r * 0.45),
        mouth_mat,
        coll,
    )
    # 眉：短横眉片（比眼睛高一点），不贴材质贴图也能把表情撑起来。
    brows = []
    for side in (-1, 1):
        brow = _box(
            f"{spec['id']}_brow_{side}",
            (eye_size * 1.3, 0.01, eye_size * 0.22),
            (side * head_r * 0.4, -head_r * 0.89, head_z - head_r * 0.02 + eye_size * 1.3),
            hair_mat,
            coll,
        )
        brow["rest_z"] = brow.location.z
        brows.append(brow)
    upper_arm_h = arm_h * 0.52
    forearm_h = arm_h - upper_arm_h
    thigh_h = leg_h * 0.52
    shin_h = leg_h - thigh_h
    elbow_z = shoulder_z - upper_arm_h
    knee_z = leg_h - thigh_h
    arms = []
    forearms = []
    limb_joints = []
    hands = []
    fingers = []
    wrist_z = shoulder_z - arm_h
    palm_h = 0.035 * (height / 1.55)
    palm_w = arm_r * 1.8
    finger_r = arm_r * 0.22
    finger_l1 = arm_h * 0.13
    finger_l2 = arm_h * 0.09
    for side in (-1, 1):
        upper = _limb(f"{spec['id']}_arm_{side}", arm_r, upper_arm_h, (side * shoulder_x, 0, shoulder_z), outfit_mat, coll)
        fore = _limb(f"{spec['id']}_forearm_{side}", arm_r * 0.85, forearm_h, (side * shoulder_x, 0, elbow_z), outfit_mat, coll)
        fore.parent = upper
        fore.matrix_parent_inverse = upper.matrix_world.inverted()
        elbow = _ball(f"{spec['id']}_elbow_{side}", arm_r * 0.95, (side * shoulder_x, 0, elbow_z), outfit_mat, coll, segments=14)
        elbow.parent = upper
        elbow.matrix_parent_inverse = upper.matrix_world.inverted()
        # 手掌 + 3 指（每指 2 段）：简化手势，挂在前臂末端跟随挥臂。
        palm = _box(f"{spec['id']}_palm_{side}", (palm_w, arm_r * 1.2, palm_h), (side * shoulder_x, 0, wrist_z - palm_h * 0.5), skin, coll)
        palm.parent = fore
        palm.matrix_parent_inverse = fore.matrix_world.inverted()
        hand_fingers = []
        for fi, x_off in enumerate((-palm_w * 0.28, 0.0, palm_w * 0.28)):
            fx = side * shoulder_x + side * x_off
            f1 = _limb(f"{spec['id']}_finger{fi}_{side}_1", finger_r, finger_l1, (fx, 0, wrist_z - palm_h), skin, coll, taper=0.8)
            f2 = _limb(f"{spec['id']}_finger{fi}_{side}_2", finger_r * 0.85, finger_l2, (fx, 0, wrist_z - palm_h - finger_l1), skin, coll, taper=0.75)
            f2.parent = f1
            f2.matrix_parent_inverse = f1.matrix_world.inverted()
            f1.parent = fore
            f1.matrix_parent_inverse = fore.matrix_world.inverted()
            hand_fingers.append((f1, f2))
        limb_joints.append(elbow)
        arms.append(upper)
        forearms.append(fore)
        hands.append(palm)
        fingers.append(hand_fingers)
    legs = []
    shins = []
    for side in (-1, 1):
        thigh = _limb(f"{spec['id']}_leg_{side}", leg_r, thigh_h, (side * hip_x, 0, leg_h), outfit_mat, coll)
        shin = _limb(f"{spec['id']}_shin_{side}", leg_r * 0.82, shin_h, (side * hip_x, 0, knee_z), outfit_mat, coll)
        shin.parent = thigh
        shin.matrix_parent_inverse = thigh.matrix_world.inverted()
        knee = _ball(f"{spec['id']}_knee_{side}", leg_r * 0.95, (side * hip_x, 0, knee_z), outfit_mat, coll, segments=14)
        knee.parent = thigh
        knee.matrix_parent_inverse = thigh.matrix_world.inverted()
        limb_joints.append(knee)
        legs.append(thigh)
        shins.append(shin)

    # 刚体分段挂到固定骨架上（不蒙皮）：换动作只转骨。
    arm_data = bpy.data.armatures.new(f"{spec['id']}_rig")
    rig = bpy.data.objects.new(f"{spec['id']}_rig", arm_data)
    coll.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    bones = {}
    for name, head_pt, tail_pt, parent in (
        ("root", (0, 0, 0), (0, 0, 0.1), None),
        ("spine", (0, 0, leg_h), (0, 0, leg_h + torso_h), "root"),
        ("neck", (0, 0, leg_h + torso_h), (0, 0, head_z - head_r * 0.5), "spine"),
        ("head", (0, 0, head_z - head_r * 0.5), (0, 0, head_z + head_r), "neck"),
        ("arm.L", (torso_w * 0.5, 0, leg_h + torso_h * 0.78), (torso_w * 0.5 + 0.3, 0, leg_h + torso_h * 0.5), "spine"),
        ("arm.R", (-torso_w * 0.5, 0, leg_h + torso_h * 0.78), (-torso_w * 0.5 - 0.3, 0, leg_h + torso_h * 0.5), "spine"),
        ("leg.L", (torso_w * 0.22, 0, leg_h), (torso_w * 0.22, 0, 0), "root"),
        ("leg.R", (-torso_w * 0.22, 0, leg_h), (-torso_w * 0.22, 0, 0), "root"),
    ):
        bone = arm_data.edit_bones.new(name)
        bone.head = head_pt
        bone.tail = tail_pt
        if parent is not None:
            bone.parent = arm_data.edit_bones[parent]
        bones[name] = bone
    bpy.ops.object.mode_set(mode="OBJECT")

    # 层级：root 是整角色的锚点（动作层往它写位移 / 转身），rig 必须挂在它下面；
    # 头是头部组的父级（发 / 口 / 眼随头部动作）；四肢与关节球挂 rig。
    for obj in (torso, neck, head, *joints, arms[0], arms[1], legs[0], legs[1]):
        obj.parent = rig
        obj.matrix_parent_inverse = rig.matrix_world.inverted()
    for obj in (hair, mouth, *eyes, *brows, *hair_extras):
        obj.parent = head
        obj.matrix_parent_inverse = head.matrix_world.inverted()
    rig.parent = root
    rig.matrix_parent_inverse = root.matrix_world.inverted()

    return {
        "arms": arms,
        "brows": brows,
        "dims": {"leg_h": leg_h, "leg_r": leg_r, "thigh_h": thigh_h, "shin_h": shin_h},
        "eyes": eyes,
        "fingers": fingers,
        "forearms": forearms,
        "hair": hair,
        "hands": hands,
        "head": head,
        "legs": legs,
        "mouth": mouth,
        "rig": rig,
        "root": root,
        "shins": shins,
        "torso": torso,
    }


def animate_character(spec, parts, frames, fps):
    """按角色的动作参数烘焙：idle 呼吸 / walk 摆腿 / wave 抬臂 / sit 下蹲 / turn 转身；
    另外每 90 帧眨一次眼。动作起点 t 以秒计，越界按最后一帧收口。"""
    act = {
        "idle": None,
        "walk": None,
        "wave": None,
        "sit": None,
        "turn": None,
        "run": None,
        "jump": None,
        "look_down": None,
        "smile": None,
        "surprised": None,
    }
    for use in spec.get("actions", []):
        if use["id"] in act:
            act[use["id"]] = use

    for frame in range(1, frames + 1):
        sec = (frame - 1) / fps
        wave = act["wave"]
        if wave is not None and sec >= wave["t"]:
            phase = min(1.0, (sec - wave["t"]) / max(1e-6, wave["duration"]))
            angle = math.radians(float(wave["params"]["angle"])) * math.sin(phase * math.pi)
            parts["arms"][1].rotation_mode = "XYZ"
            # 负号让 +X 侧手臂向外抬（绕肩关节），而不是向身体内侧摆。
            parts["arms"][1].rotation_euler = (0.0, -angle, 0.0)
            parts["arms"][1].keyframe_insert("rotation_euler", frame=frame)
            # 屈肘：前臂在肘关节处向上弯（相对上臂）
            fore = parts.get("forearms", [None, None])[1]
            if fore is not None:
                fore.rotation_mode = "XYZ"
                fore.rotation_euler = (0.0, -angle * 0.55, 0.0)
                fore.keyframe_insert("rotation_euler", frame=frame)
            # 手指/掌心：挥手时手指张开并轻微摆动，静止时保持自然弯曲。
            hand_fingers = (parts.get("fingers") or [None, None])[1]
            if hand_fingers:
                spread = 0.25 * math.sin(phase * math.pi * 2.0)
                for fi, (f1, f2) in enumerate(hand_fingers):
                    curl = 0.18 + fi * 0.04
                    f1.rotation_mode = "XYZ"
                    f1.rotation_euler = (curl + spread * (fi - 1) * 0.15, 0.0, (fi - 1) * 0.12)
                    f1.keyframe_insert("rotation_euler", frame=frame)
                    f2.rotation_mode = "XYZ"
                    f2.rotation_euler = (curl * 0.9, 0.0, 0.0)
                    f2.keyframe_insert("rotation_euler", frame=frame)

        idle = act["idle"]
        if idle is not None:
            rate = float(idle["params"]["rate"])
            breath = 1.0 + float(idle["params"]["breath"]) * math.sin(sec * 2 * math.pi * rate)
            parts["torso"].scale = (1.0, 1.0, breath)
            parts["torso"].keyframe_insert("scale", frame=frame)

        walk = act["walk"]
        if walk is not None and sec >= walk["t"]:
            phase = (sec - walk["t"]) * 2 * math.pi * float(walk["params"]["speed"])
            swing = math.sin(phase) * 0.35
            for i, leg in enumerate(parts["legs"]):
                leg.rotation_mode = "XYZ"
                s = swing if i == 0 else -swing
                leg.rotation_euler = (s, 0.0, 0.0)
                leg.keyframe_insert("rotation_euler", frame=frame)
                shin = parts.get("shins", [None, None])[i]
                if shin is not None:
                    # 屈膝：腿向后摆时小腿后折（只取正向弯曲，不反向折）
                    bend = max(0.0, -s) * 0.9
                    shin.rotation_mode = "XYZ"
                    shin.rotation_euler = (bend, 0.0, 0.0)
                    shin.keyframe_insert("rotation_euler", frame=frame)

        sit = act["sit"]
        if sit is not None:
            phase = min(1.0, sec / max(1e-6, sit["duration"]))
            dims = parts.get("dims", {})
            leg_h = float(dims.get("leg_h", 0.0))
            thigh_h = float(dims.get("thigh_h", leg_h * 0.52))
            shin_h = float(dims.get("shin_h", leg_h - thigh_h))
            # 屈膝下坐：按目标下沉量驱动关节角，root 按几何回算，避免穿地。
            target_drop = min(leg_h * 0.7, float(sit["params"]["height"]) * phase)
            hip_angle = min(1.25, target_drop / max(1e-6, leg_h) * 2.0)
            knee_angle = hip_angle * 1.9
            hip_z = thigh_h * math.cos(hip_angle) + shin_h * math.cos(max(0.0, knee_angle - hip_angle))
            actual_drop = leg_h - hip_z
            root_drop = max(0.0, min(target_drop, actual_drop))
            for i, leg in enumerate(parts["legs"]):
                leg.rotation_mode = "XYZ"
                leg.rotation_euler = (-hip_angle, 0.0, 0.0)
                leg.keyframe_insert("rotation_euler", frame=frame)
                shin = parts.get("shins", [None, None])[i]
                if shin is not None:
                    shin.rotation_mode = "XYZ"
                    shin.rotation_euler = (knee_angle, 0.0, 0.0)
                    shin.keyframe_insert("rotation_euler", frame=frame)
            parts["root"].location.z = -root_drop
            parts["root"].keyframe_insert("location", frame=frame)

        run = act["run"]
        if run is not None and sec >= run["t"]:
            phase = (sec - run["t"]) * 2 * math.pi * float(run["params"]["speed"])
            swing = math.sin(phase) * 0.6
            for i, leg in enumerate(parts["legs"]):
                s = swing if i == 0 else -swing
                leg.rotation_mode = "XYZ"
                leg.rotation_euler = (s, 0.0, 0.0)
                leg.keyframe_insert("rotation_euler", frame=frame)
                shin = parts.get("shins", [None, None])[i]
                if shin is not None:
                    bend = max(0.0, -s) * 0.9
                    shin.rotation_mode = "XYZ"
                    shin.rotation_euler = (bend, 0.0, 0.0)
                    shin.keyframe_insert("rotation_euler", frame=frame)
            parts["root"].location.z = abs(math.sin(phase)) * 0.04
            parts["root"].keyframe_insert("location", frame=frame)

        jump = act["jump"]
        if jump is not None:
            phase = min(1.0, sec / max(1e-6, jump["duration"]))
            parts["root"].location.z = float(jump["params"]["height"]) * math.sin(phase * math.pi)
            parts["root"].keyframe_insert("location", frame=frame)

        look = act["look_down"]
        if look is not None:
            phase = min(1.0, sec / max(1e-6, look["duration"]))
            parts["head"].rotation_mode = "XYZ"
            parts["head"].rotation_euler = (
                math.radians(float(look["params"]["angle"])) * phase,
                0.0,
                0.0,
            )
            parts["head"].keyframe_insert("rotation_euler", frame=frame)

        turn = act["turn"]
        if turn is not None:
            phase = min(1.0, sec / max(1e-6, turn["duration"]))
            parts["root"].rotation_mode = "XYZ"
            parts["root"].rotation_euler = (0.0, 0.0, math.radians(float(turn["params"]["angle"])) * phase)
            parts["root"].keyframe_insert("rotation_euler", frame=frame)

        # 手指默认自然弯曲（无挥手时也可见手指形状）；wave 分支已在挥手时覆写右手。
        default_fingers = parts.get("fingers") or []
        for hi, hand_fingers in enumerate(default_fingers):
            if not hand_fingers:
                continue
            is_waving = wave is not None and sec >= wave["t"] and hi == 1
            if is_waving:
                continue
            for fi, (f1, f2) in enumerate(hand_fingers):
                curl = 0.22 + fi * 0.03
                f1.rotation_mode = "XYZ"
                f1.rotation_euler = (curl, 0.0, (fi - 1) * 0.08)
                f1.keyframe_insert("rotation_euler", frame=frame)
                f2.rotation_mode = "XYZ"
                f2.rotation_euler = (curl * 0.85, 0.0, 0.0)
                f2.keyframe_insert("rotation_euler", frame=frame)

        # 眨眼：每 90 帧一次，闭合 2 帧（眼部补片纵向缩放近似）。
        blink = (frame % 90) in (0, 1)
        for eye in parts["eyes"]:
            eye.scale = (1.0, 1.0, 0.12 if blink else 1.0)
            eye.keyframe_insert("scale", frame=frame)

        # 表情通道：smile / surprised 通过动作参数驱动眉与嘴（眨眼保持独立）。
        smile = act["smile"]
        surprised = act["surprised"]
        smile_w = 0.0
        if smile is not None and sec >= smile["t"]:
            p = min(1.0, (sec - smile["t"]) / max(1e-6, smile.get("duration", 0.6)))
            smile_w = math.sin(p * math.pi) * float((smile.get("params") or {}).get("amount", 1.0))
        surprise_w = 0.0
        if surprised is not None and sec >= surprised["t"]:
            p = min(1.0, (sec - surprised["t"]) / max(1e-6, surprised.get("duration", 0.6)))
            surprise_w = math.sin(p * math.pi) * float((surprised.get("params") or {}).get("amount", 1.0))
        mouth = parts.get("mouth")
        if mouth is not None:
            mouth.scale = (1.0 + 0.8 * smile_w - 0.2 * surprise_w, 1.0, 1.0 + 3.8 * surprise_w + 0.45 * smile_w)
            mouth.keyframe_insert("scale", frame=frame)
        for bi, brow in enumerate(parts.get("brows") or []):
            side = -1.0 if bi == 0 else 1.0
            brow.rotation_mode = "XYZ"
            brow.rotation_euler = (0.0, 0.0, side * (-0.22 * smile_w + 0.28 * surprise_w))
            brow.keyframe_insert("rotation_euler", frame=frame)
            rest_z = brow.get("rest_z")
            if rest_z is not None:
                brow.location.z = float(rest_z) + 0.015 * smile_w + 0.03 * surprise_w
                brow.keyframe_insert("location", frame=frame)
