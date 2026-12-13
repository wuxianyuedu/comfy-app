"""几何节点实例化：把一个源对象撒到一张「点云网格」的每个顶点上。

鹤群、花瓣、光点这类「成百上千个同一种东西」都用它：只存一份源网格，
位置是 Python 算出来的顶点，振翅/朝向/随机差异交给节点里的数学。
"""

import bpy

from .core import link, scene


def point_cloud(name, points, c=None, yaw=None):
    """points: [(x, y, z)] → 只含顶点的网格对象，作为撒点的落点。

    yaw：每个点的朝向（弧度，绕 Z，0 = 本地 +X 指向世界 +X），写进名为 `yaw` 的属性，
    scatter_instances 会读它。
    """
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(p) for p in points], [], [])
    me.update()
    if yaw is not None:
        attr = me.attributes.new("yaw", "FLOAT", "POINT")
        attr.data.foreach_set("value", [float(v) for v in yaw])
    ob = bpy.data.objects.new(name, me)
    return link(ob, c or scene().collection)


def scatter_instances(name, target, source, seed=1, rot_var=(0.0, 0.0, 0.0), scale=(1.0, 1.0),
                      flap=(0.0, 0.35)):
    """给 target 加几何节点修改器：每个顶点上放一个 source 的实例。

    rot_var：三轴随机旋转的半幅（弧度）；scale：随机缩放的 (最小, 最大)。
    flap=(幅度, 角速度)：绕本地 X 轴的振翅（弧度、弧度/帧），每个实例相位随机。
    朝向取点云的 `yaw` 属性再叠加随机量；实例的本地 +X 是前进方向。
    源对象本身会被设为不渲染，只作为实例的模板。
    """
    source.hide_render = True
    source.hide_viewport = True

    ng = bpy.data.node_groups.new(name, "GeometryNodeTree")
    ng.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")

    def node(tname, **props):
        n = ng.nodes.new(tname)
        for k, v in props.items():
            setattr(n, k, v)
        return n

    def wire(a, out, b, inp):
        ng.links.new(a.outputs[out], b.inputs[inp])

    def operand(n, idx, v):
        """v 是常量就赋值，是节点就取它的 Value 输出，是 (节点, 输出口) 就连线。"""
        if isinstance(v, tuple):
            wire(v[0], v[1], n, idx)
        elif hasattr(v, "outputs"):
            wire(v, "Value", n, idx)
        else:
            n.inputs[idx].default_value = v

    def calc(op, a, b=None):
        n = node("ShaderNodeMath", operation=op)
        operand(n, 0, a)
        if b is not None:
            operand(n, 1, b)
        return n

    def random_float(lo, hi, sd):
        n = node("FunctionNodeRandomValue", data_type="FLOAT")
        n.inputs["Min"].default_value = lo
        n.inputs["Max"].default_value = hi
        n.inputs["Seed"].default_value = sd
        return n

    gi = node("NodeGroupInput")
    go = node("NodeGroupOutput")
    info = node("GeometryNodeObjectInfo", transform_space="ORIGINAL")
    info.inputs["Object"].default_value = source
    iop = node("GeometryNodeInstanceOnPoints")
    wire(gi, "Geometry", iop, "Points")
    wire(info, "Geometry", iop, "Instance")

    jitter = node("FunctionNodeRandomValue", data_type="FLOAT_VECTOR")
    jitter.inputs["Min"].default_value = tuple(-v for v in rot_var)
    jitter.inputs["Max"].default_value = tuple(rot_var)
    jitter.inputs["Seed"].default_value = seed

    # 朝向 = 点云 yaw + 随机抖动；振翅 = sin(帧 × 角速度 + 相位) × 幅度
    yaw = node("GeometryNodeInputNamedAttribute", data_type="FLOAT")
    yaw.inputs["Name"].default_value = "yaw"
    yaw_j = node("ShaderNodeSeparateXYZ")
    wire(jitter, "Value", yaw_j, "Vector")
    yaw_sum = calc("ADD", (yaw, "Attribute"), (yaw_j, "Z"))

    clock = node("GeometryNodeInputSceneTime")
    phase = random_float(0.0, 6.2831853, seed + 7)
    angle = calc("ADD", calc("MULTIPLY", (clock, "Frame"), flap[1]), (phase, "Value"))
    sine = calc("SINE", (angle, "Value"))
    flap_x = calc("ADD", calc("MULTIPLY", (sine, "Value"), flap[0]), (yaw_j, "X"))

    euler = node("ShaderNodeCombineXYZ")
    wire(flap_x, "Value", euler, "X")
    wire(yaw_j, "Y", euler, "Y")
    wire(yaw_sum, "Value", euler, "Z")
    if hasattr(bpy.types, "FunctionNodeEulerToRotation"):
        rot = node("FunctionNodeEulerToRotation")
        wire(euler, "Vector", rot, "Euler")
        wire(rot, "Rotation", iop, "Rotation")
    else:
        wire(euler, "Vector", iop, "Rotation")

    size = random_float(scale[0], scale[1], seed + 101)
    scaled = node("GeometryNodeScaleInstances")
    wire(iop, "Instances", scaled, "Instances")
    wire(size, "Value", scaled, "Scale")

    wire(scaled, "Instances", go, "Geometry")
    mod = target.modifiers.new(name, "NODES")
    mod.node_group = ng
    return mod
