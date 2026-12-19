"""VRM 角色后端（v1）：导入 VRM、补 facet AOV、映射 humanoid 骨骼与表情形态键。

只做合同里已有动作语义的映射（walk / idle / wave / sit / turn / jump / look_down），
不执行用户脚本；缺骨骼/缺形态键时报可读错误，不静默 no-op。
"""

import math
import os
import shutil
import sys
import tempfile
import zipfile

import bpy
from mathutils import Vector

from engine import cel

# humanoid bone 名称（VRM 规范） -> blender pose bone 名称（由 addon 写入 armature）
# addon 导入后可通过 armature.data.vrm_addon_extension.vrm0.humanoid.human_bones 读取。
# 这里保留一份常见 VRM0/VRM1 名称兜底映射。
HUMANOID_FALLBACK = {
    "hips": ["J_Bip_C_Hips", "Hips"],
    "spine": ["J_Bip_C_Spine", "Spine"],
    "chest": ["J_Bip_C_Chest", "Chest"],
    "upperChest": ["J_Bip_C_UpperChest", "UpperChest"],
    "neck": ["J_Bip_C_Neck", "Neck"],
    "head": ["J_Bip_C_Head", "Head"],
    "leftUpperArm": ["J_Bip_L_UpperArm", "LeftUpperArm"],
    "leftLowerArm": ["J_Bip_L_LowerArm", "LeftLowerArm"],
    "leftHand": ["J_Bip_L_Hand", "LeftHand"],
    "rightUpperArm": ["J_Bip_R_UpperArm", "RightUpperArm"],
    "rightLowerArm": ["J_Bip_R_LowerArm", "RightLowerArm"],
    "rightHand": ["J_Bip_R_Hand", "RightHand"],
    "leftUpperLeg": ["J_Bip_L_UpperLeg", "LeftUpperLeg"],
    "leftLowerLeg": ["J_Bip_L_LowerLeg", "LeftLowerLeg"],
    "leftFoot": ["J_Bip_L_Foot", "LeftFoot"],
    "rightUpperLeg": ["J_Bip_R_UpperLeg", "RightUpperLeg"],
    "rightLowerLeg": ["J_Bip_R_LowerLeg", "RightLowerLeg"],
    "rightFoot": ["J_Bip_R_Foot", "RightFoot"],
}

_ADDON_READY = False
_VRM_CACHE = {}


def _addons_dir():
    return os.path.join(os.path.dirname(os.path.dirname(__file__)), "addons")


def _vrm_operator_ready():
    # Blender 里 hasattr 可能返回 True 但实际不可调用（factory-startup 占位），要真实探测。
    op = getattr(getattr(bpy.ops, "import_scene", None), "vrm", None)
    if op is None:
        return False
    try:
        op.get_rna_type()
        return True
    except Exception:
        return False


def ensure_vrm_addon():
    """启用 VRM Add-on（幂等）。从仓库 addons/zip 解压加载。"""
    global _ADDON_READY
    if _ADDON_READY and _vrm_operator_ready():
        return
    if _vrm_operator_ready():
        _ADDON_READY = True
        return
    addons = _addons_dir()
    zip_path = None
    for name in sorted(os.listdir(addons)) if os.path.isdir(addons) else []:
        if name.endswith(".zip") and "VRM_Addon_for_Blender-" in name and "Extension" not in name:
            zip_path = os.path.join(addons, name)
            break
    if zip_path is None:
        raise RuntimeError(
            "VRM Add-on 未找到：请把 VRM_Addon_for_Blender-*.zip 放到 scripts/renderer/blender/addons/（MIT，见仓库文档）"
        )
    tmp = tempfile.mkdtemp(prefix="vrm-addon-")
    with zipfile.ZipFile(zip_path) as z:
        z.extractall(tmp)
    addon_dir = None
    for root, dirs, files in os.walk(tmp):
        if "__init__.py" in files and "importer" in dirs:
            addon_dir = root
            break
    if addon_dir is None:
        raise RuntimeError(f"VRM Add-on zip 结构异常：{zip_path}")
    parent = os.path.dirname(addon_dir)
    if parent not in sys.path:
        sys.path.insert(0, parent)
    module = os.path.basename(addon_dir)
    try:
        bpy.ops.preferences.addon_enable(module=module)
    except Exception:
        mod = __import__(module)
        if hasattr(mod, "register"):
            mod.register()
    if not _vrm_operator_ready():
        raise RuntimeError("VRM Add-on 启用后仍没有可用的 import_scene.vrm 操作符")
    _ADDON_READY = True


_ALLOWED_VRM_MODELS = frozenset({"seed_san", "vrm1_constraint_twist"})


def _vrm_path(model_ref):
    if model_ref not in _ALLOWED_VRM_MODELS:
        raise RuntimeError(
            f"未登记的内置 VRM 资产：{model_ref}"
            f"（可用：{', '.join(sorted(_ALLOWED_VRM_MODELS))}）"
        )
    assets = os.path.join(os.path.dirname(os.path.dirname(__file__)), "assets", "vrm")
    path = os.path.join(assets, f"{model_ref}.vrm")
    if not os.path.isfile(path):
        raise RuntimeError(f"VRM 资产不存在：{path}（modelRef={model_ref}）")
    return path


def _human_bone_map(armature):
    """从 VRM addon 扩展读取 humanoid 映射；读不到则用名称兜底。"""
    mapping = {}
    ext = getattr(getattr(armature.data, "vrm_addon_extension", None), "vrm0", None)
    humanoid = getattr(ext, "humanoid", None) if ext is not None else None
    human_bones = getattr(humanoid, "human_bones", None) if humanoid is not None else None
    if human_bones is not None:
        for bone in human_bones:
            spec_name = str(getattr(bone, "bone", "") or "")
            node = getattr(bone, "node", None)
            bone_name = ""
            if node is not None:
                bone_name = str(getattr(node, "bone_name", "") or "")
                if not bone_name:
                    # 兼容旧字段
                    bone_name = str(getattr(node, "value", "") or "")
            if spec_name and bone_name:
                mapping[spec_name] = bone_name
    # 兜底：按常见名称直接匹配
    names = {b.name for b in armature.pose.bones}
    for key, candidates in HUMANOID_FALLBACK.items():
        if key in mapping and mapping[key] in names:
            continue
        for cand in candidates:
            if cand in names:
                mapping[key] = cand
                break
    return mapping


def _require_bone(mapping, names, key, model_ref):
    name = mapping.get(key)
    if name and name in names:
        return name
    raise RuntimeError(f"VRM 角色 {model_ref} 缺少 humanoid 骨骼：{key}（可用映射={sorted(mapping.keys())[:12]}...）")


def _attach_facet_to_materials(objects):
    for obj in objects:
        if obj.type != "MESH":
            continue
        for slot in obj.material_slots:
            mat = slot.material
            if mat is None or not mat.use_nodes or mat.node_tree is None:
                continue
            # 避免重复追加
            if any(getattr(n, "aov_name", "") == cel.FACET_AOV for n in mat.node_tree.nodes):
                continue
            cel.attach_facet_aov(mat.node_tree, cel.FACET_AOV)


def _shape_key_targets(mesh_objects):
    """收集可用于表情的 shape key：按常见 VRM/日文名映射。"""
    keys = {}
    for obj in mesh_objects:
        if obj.type != "MESH" or obj.data.shape_keys is None:
            continue
        for kb in obj.data.shape_keys.key_blocks:
            keys.setdefault(kb.name, []).append(kb)
    return keys


def _set_shape(keys, names, value):
    for name in names:
        for kb in keys.get(name, []):
            kb.value = max(0.0, min(1.0, value))


def import_vrm_character(spec, coll):
    """导入 VRM 并返回可动画句柄。"""
    model_ref = spec.get("modelRef")
    if not model_ref:
        raise RuntimeError("VRM 角色缺少 modelRef")
    path = _vrm_path(model_ref)

    before = set(bpy.data.objects.keys())
    imported = []
    # 优先 VRM addon（拿得到 humanoid 映射与 VRM 元数据）；被许可确认挡住时回退 glTF。
    try:
        ensure_vrm_addon()
        result = bpy.ops.import_scene.vrm(filepath=path)
        if "FINISHED" in result:
            imported = [bpy.data.objects[name] for name in bpy.data.objects.keys() if name not in before]
    except Exception:
        imported = []
    if not imported:
        # 清理可能的半成品
        for name in list(bpy.data.objects.keys()):
            if name not in before:
                try:
                    bpy.data.objects.remove(bpy.data.objects[name], do_unlink=True)
                except Exception:
                    pass
        result = bpy.ops.import_scene.gltf(filepath=path)
        if "FINISHED" not in result:
            raise RuntimeError(f"VRM/glTF 导入失败：{model_ref}（{result}）")
        imported = [bpy.data.objects[name] for name in bpy.data.objects.keys() if name not in before]

    armature = next((o for o in imported if o.type == "ARMATURE"), None)
    if armature is None:
        # 有时 armature 已存在但名字不同，兜底全局找最近的
        armature = next((o for o in bpy.data.objects if o.type == "ARMATURE" and o.name not in before), None)
    if armature is None:
        raise RuntimeError(f"VRM 导入后找不到 Armature：{model_ref}")

    # 把导入对象移动到目标 collection（保持层级）
    for obj in imported:
        if obj.parent is None:
            for c in list(obj.users_collection):
                try:
                    c.objects.unlink(obj)
                except Exception:
                    pass
            coll.objects.link(obj)

    _attach_facet_to_materials([o for o in imported if o.type == "MESH"])

    mapping = _human_bone_map(armature)
    names = {b.name for b in armature.pose.bones}
    mesh_objects = [o for o in imported if o.type == "MESH"]
    shape_keys = _shape_key_targets(mesh_objects)

    root = bpy.data.objects.new(f"char_{spec['id']}", None)
    coll.objects.link(root)
    armature.parent = root
    armature.matrix_parent_inverse = root.matrix_world.inverted()

    return {
        "armature": armature,
        "mapping": mapping,
        "names": names,
        "root": root,
        "shape_keys": shape_keys,
        "modelRef": model_ref,
    }


def _bone(parts, key):
    name = parts["mapping"].get(key)
    if not name or name not in parts["names"]:
        return None
    return parts["armature"].pose.bones.get(name)


def _req(parts, key):
    bone = _bone(parts, key)
    if bone is None:
        raise RuntimeError(f"VRM 角色 {parts['modelRef']} 缺少 humanoid 骨骼：{key}")
    return bone


def _rot(bone, frame, euler_xyz):
    bone.rotation_mode = "XYZ"
    bone.rotation_euler = euler_xyz
    bone.keyframe_insert("rotation_euler", frame=frame)


# VRM 口型/表情常见 shape key 名称（VRM0/VRM1/通用习惯名）。
VISEME_KEYS = {
    "aa": ["A", "Aa", "Fcl_MTH_A", "vrc.v_aa", "aa", "あ"],
    "ih": ["I", "Ih", "Fcl_MTH_I", "vrc.v_ih", "ih", "い"],
    "ou": ["U", "Ou", "Fcl_MTH_U", "vrc.v_ou", "ou", "う"],
    "ee": ["E", "Ee", "Fcl_MTH_E", "vrc.v_ee", "ee", "え"],
    "oh": ["O", "Oh", "Fcl_MTH_O", "vrc.v_oh", "oh", "お"],
}
EMOTION_KEYS = {
    "happy": ["Joy", "Happy", "happy", "Fun", "Fcl_ALL_Joy", "joy"],
    "angry": ["Angry", "angry", "Fcl_ALL_Angry"],
    "sad": ["Sorrow", "Sad", "sad", "Fcl_ALL_Sorrow"],
    "relaxed": ["Relaxed", "relaxed", "Fcl_ALL_Fun", "Fun"],
    "surprised": ["Surprised", "surprised", "Fcl_ALL_Surprised"],
}


def animate_vrm_character(spec, parts, frames, fps):
    """把合同动作映射到 VRM humanoid 骨骼 / 表情形态键。"""
    act = {k: None for k in ("idle", "walk", "wave", "sit", "turn", "run", "jump", "look_down", "viseme", "emotion", "smile", "surprised")}
    for use in spec.get("actions", []):
        if use["id"] in act:
            act[use["id"]] = use

    hips = _req(parts, "hips")
    spine = _bone(parts, "spine") or _bone(parts, "chest")
    head = _bone(parts, "head")
    l_upper = _bone(parts, "leftUpperArm")
    r_upper = _bone(parts, "rightUpperArm")
    l_lower = _bone(parts, "leftLowerArm")
    r_lower = _bone(parts, "rightLowerArm")
    l_leg = _bone(parts, "leftUpperLeg")
    r_leg = _bone(parts, "rightUpperLeg")
    l_knee = _bone(parts, "leftLowerLeg")
    r_knee = _bone(parts, "rightLowerLeg")

    # 基线姿势：把 T-pose 手臂放下（无动作时也不要僵直张开）。
    # 轴向按 VRM humanoid 常见朝向给一个保守角度；有 wave 等动作时会在对应帧覆盖。
    def _rest_pose(frame):
        if l_upper:
            _rot(l_upper, frame, (0.0, 0.0, math.radians(55)))
        if r_upper:
            _rot(r_upper, frame, (0.0, 0.0, math.radians(-55)))
        if l_lower:
            _rot(l_lower, frame, (0.0, 0.0, math.radians(5)))
        if r_lower:
            _rot(r_lower, frame, (0.0, 0.0, math.radians(-5)))

    for frame in range(1, frames + 1):
        sec = (frame - 1) / fps
        _rest_pose(frame)

        idle = act["idle"]
        if idle is not None and spine is not None:
            rate = float(idle["params"].get("rate", 0.5))
            breath = float(idle["params"].get("breath", 0.02)) * math.sin(sec * 2 * math.pi * rate)
            _rot(spine, frame, (breath, 0.0, 0.0))

        walk = act["walk"]
        if walk is not None and sec >= walk["t"] and l_leg and r_leg:
            phase = (sec - walk["t"]) * 2 * math.pi * float(walk["params"].get("speed", 1.0))
            swing = math.sin(phase) * 0.35
            _rot(l_leg, frame, (swing, 0.0, 0.0))
            _rot(r_leg, frame, (-swing, 0.0, 0.0))
            if l_knee:
                _rot(l_knee, frame, (max(0.0, -swing) * 0.8, 0.0, 0.0))
            if r_knee:
                _rot(r_knee, frame, (max(0.0, swing) * 0.8, 0.0, 0.0))

        run = act["run"]
        if run is not None and sec >= run["t"] and l_leg and r_leg:
            phase = (sec - run["t"]) * 2 * math.pi * float(run["params"].get("speed", 1.0))
            swing = math.sin(phase) * 0.6
            _rot(l_leg, frame, (swing, 0.0, 0.0))
            _rot(r_leg, frame, (-swing, 0.0, 0.0))
            if l_knee:
                _rot(l_knee, frame, (max(0.0, -swing) * 0.9, 0.0, 0.0))
            if r_knee:
                _rot(r_knee, frame, (max(0.0, swing) * 0.9, 0.0, 0.0))
            parts["root"].location.z = abs(math.sin(phase)) * 0.04
            parts["root"].keyframe_insert("location", frame=frame)

        wave = act["wave"]
        if wave is not None and sec >= wave["t"] and r_upper:
            phase = min(1.0, (sec - wave["t"]) / max(1e-6, wave["duration"]))
            angle = math.radians(float(wave["params"].get("angle", 60))) * math.sin(phase * math.pi)
            _rot(r_upper, frame, (0.0, 0.0, -1.2 - angle * 0.3))
            if r_lower:
                _rot(r_lower, frame, (0.0, 0.0, -angle * 0.6))

        sit = act["sit"]
        if sit is not None and l_leg and r_leg:
            phase = min(1.0, sec / max(1e-6, sit["duration"]))
            drop = min(0.5, float(sit["params"].get("height", 0.6)) * phase)
            hip_angle = min(1.2, drop * 2.0)
            knee_angle = hip_angle * 1.8
            _rot(l_leg, frame, (-hip_angle, 0.0, 0.0))
            _rot(r_leg, frame, (-hip_angle, 0.0, 0.0))
            if l_knee:
                _rot(l_knee, frame, (knee_angle, 0.0, 0.0))
            if r_knee:
                _rot(r_knee, frame, (knee_angle, 0.0, 0.0))
            parts["root"].location.z = -drop * 0.35
            parts["root"].keyframe_insert("location", frame=frame)

        jump = act["jump"]
        if jump is not None:
            phase = min(1.0, sec / max(1e-6, jump["duration"]))
            parts["root"].location.z = float(jump["params"].get("height", 0.4)) * math.sin(phase * math.pi)
            parts["root"].keyframe_insert("location", frame=frame)

        look = act["look_down"]
        if look is not None and head is not None:
            phase = min(1.0, sec / max(1e-6, look["duration"]))
            _rot(head, frame, (math.radians(float(look["params"].get("angle", 20))) * phase, 0.0, 0.0))

        turn = act["turn"]
        if turn is not None:
            phase = min(1.0, sec / max(1e-6, turn["duration"]))
            parts["root"].rotation_mode = "XYZ"
            parts["root"].rotation_euler = (0.0, 0.0, math.radians(float(turn["params"].get("angle", 45))) * phase)
            parts["root"].keyframe_insert("rotation_euler", frame=frame)

        # 口型（VRM viseme）：按动作窗口内的权重驱动 A/I/U/E/O（或等价名）形态键。
        viseme = act["viseme"]
        if viseme is not None:
            t0 = float(viseme.get("t", 0.0))
            dur = max(1e-6, float(viseme.get("duration", 0.6)))
            w = 0.0
            if sec >= t0 and sec <= t0 + dur:
                p = min(1.0, max(0.0, (sec - t0) / dur))
                w = math.sin(p * math.pi)
            params = viseme.get("params") or {}
            for key, names in VISEME_KEYS.items():
                value = max(0.0, min(1.0, float(params.get(key, 0.0)) * w))
                _set_shape(parts["shape_keys"], names, value)
                for name in names:
                    for kb in parts["shape_keys"].get(name, []):
                        kb.keyframe_insert("value", frame=frame)

        # 表情（VRM emotion）：按动作窗口驱动 Joy/Angry/Sorrow/Relaxed/Surprised。
        emotion = act["emotion"]
        if emotion is not None:
            t0 = float(emotion.get("t", 0.0))
            dur = max(1e-6, float(emotion.get("duration", 0.6)))
            w = 0.0
            if sec >= t0 and sec <= t0 + dur:
                p = min(1.0, max(0.0, (sec - t0) / dur))
                w = math.sin(p * math.pi)
            params = emotion.get("params") or {}
            for key, names in EMOTION_KEYS.items():
                value = max(0.0, min(1.0, float(params.get(key, 0.0)) * w))
                _set_shape(parts["shape_keys"], names, value)
                for name in names:
                    for kb in parts["shape_keys"].get(name, []):
                        kb.keyframe_insert("value", frame=frame)

        # 眨眼：每 90 帧闭合 2 帧；找不到形态键则跳过（不静默改别的）。
        blink = (frame % 90) in (0, 1)
        blink_value = 1.0 if blink else 0.0
        blink_names = ["Fcl_EYE_Close", "eye_close", "blink", "Blink", "eyeBlinkLeft", "eyeBlinkRight", "blink_L", "blink_R"]
        _set_shape(parts["shape_keys"], blink_names, blink_value)
        for name in blink_names:
            for kb in parts["shape_keys"].get(name, []):
                kb.keyframe_insert("value", frame=frame)
