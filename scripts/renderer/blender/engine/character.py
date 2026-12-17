"""参数化角色的构建与动画（P4-D / L2）。

固定骨架 + 身体部件 + 眨眼/口型两个 morph 通道；动作只吃作业里已合并默认值的参数
（walk / idle / wave / sit / turn）。与道具动画同一约定：所有几何都是引擎现搭，
合同只提供数值与 id，不执行用户脚本。

坐标约定与道具一致：+Z 向上（调用方传入的 position 已换成 Blender 坐标），角色脚底在
root 原点、身高沿 +Z。
"""

import math

import bpy
from mathutils import Matrix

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
    sclera_mat = _mat(f"sclera_{spec['id']}", "#f7f3ee", t_lit, t_deep)

    head_r = 0.11 * (height / 1.55) * (0.9 + 0.2 * float(spec["head"]["jaw"]))
    head_z = height - head_r
    head_bottom = head_z - head_r
    torso_h = height * 0.32
    torso_w = 0.28 * build
    leg_h = height * 0.46
    arm_h = height * 0.36
    torso_top = leg_h + torso_h
    # 关节位置：肩在躯干上缘略下、髋在躯干底面；四肢原点就落在这里（旋转轴）。
    shoulder_z = leg_h + torso_h * 0.92
    arm_r = 0.045 * build
    leg_r = 0.055 * build
    shoulder_x = torso_w * 0.5 + arm_r * 0.5
    hip_x = torso_w * 0.22

    root = bpy.data.objects.new(f"char_{spec['id']}", None)
    coll.objects.link(root)

    torso = _box(f"{spec['id']}_torso", (torso_w, 0.16 * build, torso_h), (0, 0, leg_h + torso_h * 0.5), outfit_mat, coll)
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
    eye_z = head_z - head_r * 0.02
    eyes = []
    for side in (-1, 1):
        eye_x = side * head_r * 0.4
        iris_y = -head_r * 0.84 - eye_size * 0.18
        # 眼白：略大、压扁成杏仁形，垫在虹膜后面。
        sclera = _ball(
            f"{spec['id']}_sclera_{side}",
            eye_size * 1.25,
            (eye_x, -head_r * 0.84, eye_z),
            sclera_mat,
            coll,
            segments=20,
        )
        # 压扁成浅透镜、嵌进脸里：球体直接露出来会成「金鱼眼」。
        sclera.data.transform(Matrix.Diagonal((1.05, 0.45, 0.95, 1.0)))
        eye = _ball(
            f"{spec['id']}_eye_{side}",
            eye_size * 0.92,
            (eye_x, iris_y, eye_z),
            eye_mat,
            coll,
            segments=20,
        )
        eye.data.transform(Matrix.Diagonal((1.0, 0.5, 1.0, 1.0)))
        # 瞳孔：贴在虹膜前表面的薄片；挂在虹膜下，眨眼时一起合上。
        pupil = _ball(
            f"{spec['id']}_pupil_{side}",
            eye_size * 0.4,
            (eye_x, iris_y - eye_size * 0.36, eye_z),
            mouth_mat,
            coll,
            segments=12,
        )
        pupil.data.transform(Matrix.Diagonal((1.0, 0.3, 1.0, 1.0)))
        # 高光：虹膜前上方的小白球。
        highlight = _ball(
            f"{spec['id']}_eye_hi_{side}",
            eye_size * 0.16,
            (eye_x - eye_size * 0.25, iris_y - eye_size * 0.42, eye_z + eye_size * 0.4),
            cel.flat_material(f"eye_hi_{spec['id']}", "#ffffff", strength=1.6),
            coll,
            segments=12,
        )
        for child in (sclera, pupil, highlight):
            child.parent = eye
            child.matrix_parent_inverse = eye.matrix_world.inverted()
        eyes.append(eye)
    mouth = _box(
        f"{spec['id']}_mouth",
        (eye_size * 1.9, 0.01, eye_size * 0.35),
        (0, -head_r * 0.89, head_z - head_r * 0.5),
        mouth_mat,
        coll,
    )
    brows = []
    for side in (-1, 1):
        brow = _box(
            f"{spec['id']}_brow_{side}",
            (eye_size * 1.3, 0.01, eye_size * 0.24),
            (side * head_r * 0.4, -head_r * 0.86, eye_z + eye_size * 1.62),
            mouth_mat,
            coll,
        )
        brows.append(brow)

    arms = []
    for side in (-1, 1):
        arm = _limb(f"{spec['id']}_arm_{side}", arm_r, arm_h, (side * shoulder_x, 0, shoulder_z), outfit_mat, coll)
        arms.append(arm)
    legs = []
    for side in (-1, 1):
        leg = _limb(f"{spec['id']}_leg_{side}", leg_r, leg_h, (side * hip_x, 0, leg_h), outfit_mat, coll)
        legs.append(leg)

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
        "dims": {"leg_h": leg_h, "leg_r": leg_r},
        "eyes": eyes,
        "hair": hair,
        "head": head,
        "legs": legs,
        "mouth": mouth,
        "rig": rig,
        "root": root,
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
                leg.rotation_euler = (swing if i == 0 else -swing, 0.0, 0.0)
                leg.keyframe_insert("rotation_euler", frame=frame)

        sit = act["sit"]
        if sit is not None:
            phase = min(1.0, sec / max(1e-6, sit["duration"]))
            # 屈髋坐地（没有膝关节的近似）：按请求的下沉量收髋，同时把双腿向前转到
            # 脚仍然落在地面的角度 —— 只下沉 root 会把人沉进地板。
            dims = parts.get("dims", {})
            leg_h = float(dims.get("leg_h", 0.0))
            drop = min(leg_h, float(sit["params"]["height"]) * phase)
            hip_z = max(0.0, leg_h - drop)
            cos_phi = 1.0 if leg_h <= 0.0 else max(-1.0, min(1.0, hip_z / leg_h))
            phi = math.acos(cos_phi) * phase
            for leg in parts["legs"]:
                leg.rotation_mode = "XYZ"
                leg.rotation_euler = (-phi, 0.0, 0.0)
                leg.keyframe_insert("rotation_euler", frame=frame)
            parts["root"].location.z = -drop
            parts["root"].keyframe_insert("location", frame=frame)

        run = act["run"]
        if run is not None and sec >= run["t"]:
            phase = (sec - run["t"]) * 2 * math.pi * float(run["params"]["speed"])
            swing = math.sin(phase) * 0.6
            for i, leg in enumerate(parts["legs"]):
                leg.rotation_mode = "XYZ"
                leg.rotation_euler = (swing if i == 0 else -swing, 0.0, 0.0)
                leg.keyframe_insert("rotation_euler", frame=frame)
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

        # 眨眼：每 90 帧一次，闭合 2 帧（morph 用眼睛纵向缩放近似）。
        blink = (frame % 90) in (0, 1)
        for eye in parts["eyes"]:
            eye.scale = (1.0, 1.0, 0.12 if blink else 1.0)
            eye.keyframe_insert("scale", frame=frame)
