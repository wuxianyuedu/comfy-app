"""赛璐璐（toon）材质、自发光材质与折面描线（合成器描线用的折面 AOV）。

思路：漫反射 → Shader to RGB 取出「真实光照读数」（含投影、环境光）→ 常数色阶切成
2~3 阶 → 色阶查表换成指定的亮/暗/深色。高光与投影沿用场景里真实的灯，
所以一份材质在不同光照下自动成立。只支持 EEVEE（Shader to RGB 是 EEVEE 专有）。

读数量纲（Blender 5.3 实测，见 examples 里的校准板）——白色漫反射面上的读数：
    读数 = 环境光 A + Σ 灯强度 S × max(0, N·L)
其中 A 是 World 背景的「亮度 × 强度」，N 是朝向相机那一侧的法线（背面照光时 EEVEE
会把法线翻向观察者，所以单片平面的背面读数和正面一样）。make_sun 的 strength 就是
这里的 S：正对灯的面比背光面亮这么多。Blender 灯自己的能量是辐照度，读数增量是
能量 ÷ π，这个 π 在 make_sun 里乘过了，外面不用管。
"""

import math

import bpy
from mathutils import Vector

from . import core
from .core import color, link, scene, set_interp, sun_rotation, tint

AMBIENT = 0.32
SUN = 0.78
SHADOW_TINT = (0.60, 0.62, 0.95)   # 暗面偏冷（蓝紫），动画里最常见的阴影色相
DEEP_TINT = (0.42, 0.44, 0.78)


# ---------------------------------------------------------------------------
# 节点小工具
# ---------------------------------------------------------------------------

def _clear(id_block):
    nt = id_block.node_tree
    nt.nodes.clear()
    return nt


def nd(nt, tname, loc=(0, 0), **props):
    node = nt.nodes.new(tname)
    node.location = loc
    for k, v in props.items():
        setattr(node, k, v)
    return node


def feed(nt, a, out, b, inp):
    nt.links.new(a.outputs[out], b.inputs[inp])
    return b


def put(node, inp, value):
    """给插口赋值；值是 (节点, 输出名) 就连线，否则当常量。"""
    sock = node.inputs[inp]
    if isinstance(value, tuple) and len(value) == 2 and hasattr(value[0], "outputs"):
        node.id_data.links.new(value[0].outputs[value[1]], sock)
    else:
        sock.default_value = value
    return sock


def src(value, default_out):
    """常量保持原样，(节点, 输出名) 原样，(节点,) 用默认输出口。"""
    if isinstance(value, tuple) and len(value) == 1 and hasattr(value[0], "outputs"):
        return (value[0], default_out)
    return value


def math_node(nt, op, a, b=None, clamp=False, loc=(0, 0)):
    node = nd(nt, "ShaderNodeMath", loc, operation=op, use_clamp=clamp)
    put(node, 0, src(a, "Value"))
    if b is not None:
        put(node, 1, src(b, "Value"))
    return node


def map_range(nt, value, fmin, fmax, tmin=0.0, tmax=1.0, interp="LINEAR", loc=(0, 0)):
    node = nd(nt, "ShaderNodeMapRange", loc, interpolation_type=interp, clamp=True)
    put(node, "Value", src(value, "Value"))
    put(node, "From Min", fmin)
    put(node, "From Max", fmax)
    put(node, "To Min", tmin)
    put(node, "To Max", tmax)
    return node


def ramp(nt, stops, interp="LINEAR", fac=None, loc=(0, 0)):
    """stops: [(位置, RGBA)]。元素可用 node.color_ramp.elements 改色/打关键帧。"""
    node = nd(nt, "ShaderNodeValToRGB", loc)
    cr = node.color_ramp
    cr.interpolation = interp
    while len(cr.elements) > 1:
        cr.elements.remove(cr.elements[-1])
    cr.elements[0].position = stops[0][0]
    cr.elements[0].color = stops[0][1]
    for pos, col in stops[1:]:
        cr.elements.new(pos).color = col
    if fac is not None:
        put(node, "Fac", src(fac, "Fac"))
    return node


def mix_rgb(nt, a, b, fac=1.0, blend="MIX", loc=(0, 0)):
    """颜色混合；a、b 为 RGBA 常量或 (节点, 输出名)。结果在 outputs[2]。"""
    node = nd(nt, "ShaderNodeMix", loc, data_type="RGBA", blend_type=blend)
    put(node, 6, src(a, "Color"))
    put(node, 7, src(b, "Color"))
    put(node, 0, src(fac, "Value"))
    return node


def mix_shader(nt, s1, s2, fac, loc=(0, 0)):
    node = nd(nt, "ShaderNodeMixShader", loc)
    put(node, 1, s1)
    put(node, 2, s2)
    put(node, 0, src(fac, "Value"))
    return node


def emission(nt, col, strength=1.0, loc=(0, 0)):
    node = nd(nt, "ShaderNodeEmission", loc)
    put(node, "Color", src(col, "Color"))
    put(node, "Strength", strength)
    return node


def out_surface(nt, node, out=0):
    o = nd(nt, "ShaderNodeOutputMaterial", (node.location.x + 220, node.location.y))
    feed(nt, node, out, o, "Surface")
    return o


def output_name(node):
    """几种常用节点的主输出口名，省得调用处各自判断。"""
    return {"ShaderNodeMapRange": "Result", "ShaderNodeMath": "Value",
            "ShaderNodeValToRGB": "Color", "ShaderNodeMix": 2}.get(node.bl_idname, "Value")


# ---------------------------------------------------------------------------
# 材质
# ---------------------------------------------------------------------------

def cel_material(name, base, shadow=None, deep=None, t_lit=0.50, t_deep=0.20, soft=0.0,
                 back=None, rim=0.0, rim_color="#fff1dc", rim_width=0.30, rim_lit_only=True,
                 noise=0.0, noise_scale=90.0, alpha=1.0, translucent=0.0, glow=0.0,
                 light_tint=0.6, backface_culling=False, fade=None, debug=None, rim_gate="sun",
                 facet=None):
    """赛璐璐材质。返回 (材质, 控制点)，控制点里的色阶可按镜头改色或打关键帧。

    base/shadow/deep/back：颜色（十六进制 sRGB，或 0~1 的 sRGB 三/四元组）；缺省按阴影色相从 base 推。
    soft：色阶边缘的过渡宽度（0 = 硬边）。
    rim：轮廓光强度。rim_gate="sun" 时只出现在朝向主光的那一侧边缘（逆光镜头里才有
    「一圈光边」）；"lit" 时限定在受光面；None 时整圈都有。主光方向用 aim_key_light 设。
    translucent：透光比例（窗帘、花瓣这类逆光发亮的薄片）。light_tint：灯光颜色对固有色
    的浸染强度（夕照把白纸染成橙）。glow：自发光强度（按固有色叠加）。
    fade=(近, 远, 颜色)：随相机距离融入指定颜色，远景靠它接到地平线而不露出几何边缘。
    facet=AOV 名：把「折面 ID」写进这个 AOV，供 post.setup_post(outline=...) 在合成器里描线。
    没写 AOV 的物体（背景、云）不描线。要先 ensure_facet_aov() 登记。
    debug="reading"：不输出颜色，直接输出「光照读数」（灰度），用来实测环境光有多亮、
    据此定 t_lit / t_deep。配 view_transform="Standard" 渲染后取板子中心的像素，sRGB 解码即读数
    （PNG 读回来的是 sRGB 编码值）。
    """
    mat = bpy.data.materials.new(name)
    nt = _clear(mat)
    base = color(base)
    back = color(back) if back is not None else None
    shadow = color(shadow) if shadow is not None else tint(base, SHADOW_TINT)
    deep = color(deep) if deep is not None else tint(base, DEEP_TINT)

    # 1) 真实光照读数：漫反射（可掺透光）→ 亮度
    diff = nd(nt, "ShaderNodeBsdfDiffuse", (-1100, 200))
    put(diff, "Color", (1.0, 1.0, 1.0, 1.0))
    shade = (diff, "BSDF")
    if translucent > 0.0:
        tr = nd(nt, "ShaderNodeBsdfTranslucent", (-1100, 20))
        put(tr, "Color", (1.0, 1.0, 1.0, 1.0))
        shade = (mix_shader(nt, (diff, "BSDF"), (tr, "BSDF"), translucent, (-900, 160)), "Shader")
    s2r = nd(nt, "ShaderNodeShaderToRGB", (-720, 200))
    put(s2r, "Shader", shade)
    luma = nd(nt, "ShaderNodeRGBToBW", (-540, 200))
    feed(nt, s2r, "Color", luma, "Color")
    if debug == "reading":
        out_surface(nt, emission(nt, (luma, "Val"), 1.0, (-300, 200)), "Emission")
        return mat, {"thr": None, "tone": None, "material": mat}

    # 2) 读数 → 色阶号（0 / 0.5 / 1）
    if soft > 0.0:
        stops = [(0.0, (0, 0, 0, 1)), (t_deep - soft * 0.5, (0, 0, 0, 1)),
                 (t_deep + soft * 0.5, (0.5, 0.5, 0.5, 1)), (t_lit - soft * 0.5, (0.5, 0.5, 0.5, 1)),
                 (t_lit + soft * 0.5, (1, 1, 1, 1))]
        thr = ramp(nt, stops, "LINEAR", (luma, "Val"), (-340, 200))
    else:
        thr = ramp(nt, [(0.0, (0, 0, 0, 1)), (t_deep, (0.5, 0.5, 0.5, 1)), (t_lit, (1, 1, 1, 1))],
                   "CONSTANT", (luma, "Val"), (-340, 200))
    lit_gate = math_node(nt, "GREATER_THAN", (thr, "Color"), 0.9, loc=(-120, 420))

    # 3) 色阶号 → 颜色；双面纸的背面另配一套
    def tone_ramp(lit_col, sh_col, dp_col, y):
        return ramp(nt, [(0.0, dp_col), (0.25, sh_col), (0.75, lit_col)], "CONSTANT",
                    (thr, "Color"), (-120, y))

    front = tone_ramp(base, shadow, deep, 120)
    tone_out = (front, "Color")
    if back is not None:
        rear = tone_ramp(back, tint(back, SHADOW_TINT), tint(back, DEEP_TINT), -40)
        geo = nd(nt, "ShaderNodeNewGeometry", (-120, -220))
        tone_out = (mix_rgb(nt, tone_out, (rear, "Color"), (geo, "Backfacing"), loc=(100, 60)), 2)

    # 4) 光色浸染：读数色 ÷ 自身亮度 = 等亮度的光色，亮面多浸、暗面少浸
    if light_tint > 0.0:
        lc = nd(nt, "ShaderNodeRGBToBW", (-540, -420))
        feed(nt, s2r, "Color", lc, "Color")
        inv = math_node(nt, "DIVIDE", 1.0, (math_node(nt, "MAXIMUM", (lc, "Val"), 0.02, loc=(-540, -560)), "Value"),
                        loc=(-360, -560))
        chroma = nd(nt, "ShaderNodeVectorMath", (-180, -420), operation="SCALE")
        put(chroma, 0, (s2r, "Color"))
        put(chroma, "Scale", (inv, "Value"))
        amt = math_node(nt, "MULTIPLY_ADD", (lit_gate, "Value"), light_tint * 0.7, loc=(100, -420))
        put(amt, 2, light_tint * 0.3)
        light_col = mix_rgb(nt, (1, 1, 1, 1), (chroma, "Vector"), (amt, "Value"), loc=(300, -420))
        tone_out = (mix_rgb(nt, tone_out, (light_col, 2), 1.0, "MULTIPLY", loc=(300, 60)), 2)

    # 5) 纸纹/布纹：噪声微调亮度
    if noise > 0.0:
        tc = nd(nt, "ShaderNodeTexCoord", (-1100, -760))
        nz = nd(nt, "ShaderNodeTexNoise", (-900, -760))
        put(nz, "Vector", (tc, "Object"))
        put(nz, "Scale", noise_scale)
        put(nz, "Detail", 3.0)
        var = map_range(nt, (nz, "Fac"), 0.35, 0.65, 1.0 - noise, 1.0 + noise, loc=(-700, -760))
        tone_out = (mix_rgb(nt, tone_out, (var, "Result"), 1.0, "MULTIPLY", loc=(520, 60)), 2)

    # 6) 轮廓光：掠射角处叠一层暖白；默认按主光方向限定在向阳的一侧
    if rim > 0.0:
        lw = nd(nt, "ShaderNodeLayerWeight", (-1100, 640))
        put(lw, "Blend", 0.5)
        mask = map_range(nt, (lw, "Facing"), 1.0 - rim_width, 1.0 - rim_width + 0.10, 0.0, 1.0,
                         "SMOOTHSTEP", loc=(-900, 640))
        if rim_gate == "sun":
            geo = nd(nt, "ShaderNodeNewGeometry", (-1100, 900))
            ldir = nd(nt, "ShaderNodeCombineXYZ", (-1100, 1060))
            for i, v in enumerate(_KEY_LIGHT_DIR):
                ldir.inputs[i].default_value = v
            _KEY_LIGHT_USERS.append(ldir)
            ndl = nd(nt, "ShaderNodeVectorMath", (-900, 980), operation="DOT_PRODUCT")
            put(ndl, 0, (geo, "Normal"))
            put(ndl, 1, (ldir, "Vector"))
            gate = map_range(nt, (ndl, "Value"), -0.35, 0.05, 0.0, 1.0, "SMOOTHSTEP", loc=(-700, 980))
            mask = math_node(nt, "MULTIPLY", (mask, "Result"), (gate, "Result"), loc=(-500, 760))
        elif rim_lit_only:
            mask = math_node(nt, "MULTIPLY", (mask, "Result"), (lit_gate, "Value"), loc=(-700, 640))
        amt = math_node(nt, "MULTIPLY", (mask, output_name(mask)), rim, loc=(-300, 640))
        tone_out = (mix_rgb(nt, tone_out, color(rim_color), (amt, "Value"), "ADD", loc=(720, 60)), 2)

    # 7) 自发光
    if glow > 0.0:
        tone_out = (mix_rgb(nt, tone_out, base, glow, "ADD", loc=(920, 60)), 2)

    # 8) 折面 ID（给合成器描线用）：世界法线编码成颜色，法线不同的面颜色就不同；
    #    再按对象随机值各加一点偏移，相邻物体同一朝向的面之间也能分出一条线
    if facet is not None:
        attach_facet_aov(nt, facet)

    emi = emission(nt, tone_out, 1.0, (1120, 60))
    surf = (emi, "Emission")
    if fade is not None:
        near, far, haze_col = fade
        cam = nd(nt, "ShaderNodeCameraData", (1120, -320))
        fac = map_range(nt, (cam, "View Distance"), near, far, 0.0, 1.0, "SMOOTHSTEP", loc=(1300, -320))
        hazy = mix_rgb(nt, tone_out, color(haze_col) if isinstance(haze_col, str) else haze_col,
                       (fac, "Result"), loc=(1500, 0))
        surf = (emission(nt, (hazy, 2), 1.0, (1700, 0)), "Emission")
        fade_socket = hazy.inputs[7]
    else:
        fade_socket = None
    if alpha < 1.0:
        trans = nd(nt, "ShaderNodeBsdfTransparent", (1700, -520))
        mixed = mix_shader(nt, (trans, "BSDF"), surf, alpha, (1900, -200))
        out_surface(nt, mixed, "Shader")
        mat.surface_render_method = "BLENDED"
    else:
        out_surface(nt, surf[0], surf[1])
    mat.use_backface_culling = backface_culling
    mat.diffuse_color = base
    # 控制点：tone / thr 两个色阶改色或挪阈值（按镜头换色调用点）；fade 是远景融入的颜色插口
    return mat, {"tone": front.color_ramp, "thr": thr.color_ramp, "material": mat, "fade": fade_socket}


def flat_material(name, col, strength=1.0, alpha=1.0, backface_culling=False, skip_outline=False):
    """不受光照的纯色（远处剪影、发光体）。

    skip_outline=True：这个物体周围不描墨线（见 glow_material）。
    """
    mat = bpy.data.materials.new(name)
    nt = _clear(mat)
    emi = emission(nt, color(col), strength, (0, 0))
    if alpha < 1.0:
        trans = nd(nt, "ShaderNodeBsdfTransparent", (0, -200))
        mixed = mix_shader(nt, (trans, "BSDF"), (emi, "Emission"), alpha, (220, -60))
        out_surface(nt, mixed, "Shader")
        mat.surface_render_method = "BLENDED"
    else:
        out_surface(nt, emi, "Emission")
    if skip_outline:
        mark_no_outline(nt)
    mat.use_backface_culling = backface_culling
    mat.diffuse_color = color(col)
    return mat


def glow_material(name, col, strength=6.0, skip_outline=True):
    """光点、浮尘这类小发光件。

    默认 skip_outline=True：描线是按「折面 AOV 的落差」找边界的，发光件不写折面 AOV，
    叠在写了折面值的背景（纸、墙）前面，轮廓就被当成一条折边描上黑圈——
    一颗白点外面套个墨环（实测：第一镜的红纸上有两颗）。往「不描线」AOV 里写 1，合成器就把它们周围的墨线抹掉。
    贴着天空（天空也不写折面）时本来就没有这个圈，但镜头一动背景就换了，所以默认一律开。
    """
    return flat_material(name, col, strength=strength, skip_outline=skip_outline)


def gradient_material(name, stops, axis="Z", strength=1.0, additive=True):
    """沿物体包围盒某轴渐变的半透明自发光（光柱、速度线、雾带）。

    stops: [(0..1, 颜色, 强度)]。additive=True 用相加混合，叠在背景上不发灰。
    """
    mat = bpy.data.materials.new(name)
    nt = _clear(mat)
    tc = nd(nt, "ShaderNodeTexCoord", (-800, 0))
    sep = nd(nt, "ShaderNodeSeparateXYZ", (-620, 0))
    feed(nt, tc, "Generated", sep, "Vector")
    col_ramp = ramp(nt, [(p, c) for p, c, _ in stops], "EASE", (sep, axis), (-400, 120))
    str_ramp = ramp(nt, [(p, (s, s, s, 1)) for p, _, s in stops], "EASE", (sep, axis), (-400, -160))
    emi = emission(nt, (col_ramp, "Color"), 1.0, (-160, 120))
    feed(nt, math_node(nt, "MULTIPLY", (str_ramp, "Color"), strength, loc=(-160, -160)), "Value", emi, "Strength")
    trans = nd(nt, "ShaderNodeBsdfTransparent", (-160, -360))
    if additive:
        mixed = nd(nt, "ShaderNodeAddShader", (80, 0))
        put(mixed, 0, (trans, "BSDF"))
        put(mixed, 1, (emi, "Emission"))
    else:
        mixed = mix_shader(nt, (trans, "BSDF"), (emi, "Emission"), (str_ramp, "Color"), (80, 0))
    out_surface(nt, mixed, "Shader")
    mat.surface_render_method = "BLENDED"
    return mat


def ink_material(name, col="#2a1a1f"):
    """描边壳的墨线：纯色、背面剔除；阴影/反射射线一律放行，壳不挡光也不投多余的影。"""
    mat = bpy.data.materials.new(name)
    nt = _clear(mat)
    emi = emission(nt, color(col), 1.0, (0, 0))
    trans = nd(nt, "ShaderNodeBsdfTransparent", (0, -200))
    lp = nd(nt, "ShaderNodeLightPath", (0, 200))
    hidden = math_node(nt, "MAXIMUM", (lp, "Is Shadow Ray"), (lp, "Is Reflection Ray"), loc=(220, 200))
    mixed = mix_shader(nt, (emi, "Emission"), (trans, "BSDF"), (hidden, "Value"), (440, 0))
    out_surface(nt, mixed, "Shader")
    mat.use_backface_culling = True
    mat.diffuse_color = color(col)
    return mat


def outline(ob, ink, thickness, paper=None, edge=None, even=True):
    """反转壳描边：向外扩一圈纯色壳，正面被剔除、只剩边缘露出。

    薄片要同时给 paper（纸厚），壳的边缘才会向外扩；edge 是纸的切口颜色。
    材质槽顺序固定为 [纸面, 切口, 墨]。
    even=False：不做「均匀厚度」补偿。细长尖刺形的面（长宽比很大的颈、尾、喙）
    开了均匀厚度后，针尖角处的补偿会放大几十倍、顶点飞出去；这类部件要关掉。
    """
    me = ob.data
    if len(me.materials) == 0:
        raise ValueError("outline 需要对象先有一个表面材质")
    while len(me.materials) < 3:
        me.materials.append(me.materials[0])
    me.materials[1] = edge if edge is not None else me.materials[0]
    me.materials[2] = ink

    def shell(mod_name, thick, offset, mat_off, rim_off, flip=False):
        mod = ob.modifiers.new(mod_name, "SOLIDIFY")
        mod.thickness = thick
        mod.offset = offset
        mod.use_rim = True
        mod.use_even_offset = even
        mod.use_quality_normals = True
        mod.material_offset = mat_off
        mod.material_offset_rim = rim_off
        mod.use_flip_normals = flip
        return mod

    if paper is not None:
        shell("paper", paper, 1.0, 0, 1)
    # 墨壳必须翻法线：否则壳朝向相机的面算正面、被剔除，等于没描边
    return shell("ink", thickness, 1.0, 2, 2, flip=True)


def paper_shell(ob, thickness, edge=None):
    """给薄片一层纸厚（不描边）。材质槽 [纸面, 切口]；描线交给合成器（见 facet / setup_post）。"""
    me = ob.data
    if len(me.materials) == 0:
        raise ValueError("paper_shell 需要对象先有一个表面材质")
    me.materials.append(edge if edge is not None else me.materials[0])
    mod = ob.modifiers.new("paper", "SOLIDIFY")
    mod.thickness = thickness
    mod.offset = 1.0
    mod.use_rim = True
    mod.use_even_offset = False
    mod.use_quality_normals = True
    mod.material_offset = 0
    mod.material_offset_rim = 1
    return mod


# ---------------------------------------------------------------------------
# 灯光与阈值标定
# ---------------------------------------------------------------------------

def thresholds(ambient, sun=SUN, terminator=0.10, deep_ratio=0.60):
    """由环境光读数推出 (t_lit, t_deep)。

    ambient：只被环境光照到的读数。想实测就用 debug="reading" 的板，让朝向相机那一侧的
    法线与每盏灯都垂直（或背对）——背面对着相机的板不行，EEVEE 会把它的法线翻过来照。
    直接算的话是 cel.luminance(环境色) * 环境强度。
    sun：主灯的 strength（读数增量）。terminator：明暗交界线放在越过几何明暗线多远
    （0 = 正好在 N·L=0 处，越大亮面越窄）。
    deep_ratio：深色阶的读数 = ambient × 该比例，只有被遮住一部分环境光的地方才落到它。
    """
    return ambient + sun * terminator, ambient * deep_ratio


def luminance(col):
    """颜色的亮度（线性）。颜色是十六进制 sRGB，或 0~1 的 sRGB 三/四元组（同 core.color）。"""
    r, g, b = color(col)[:3]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


LOOK_ORDER = ("deep", "shadow", "lit")


def key_look(ctl, frame, lit=None, shadow=None, deep=None, fade=None, mode="CONSTANT"):
    """在 frame 处给材质换一套色，返回控制点。切镜头时整体换色用（黄昏 → 夜）。

    lit / shadow / deep 三个色阶、fade（远景融入的颜色）只改传了的；mode=CONSTANT 瞬间换，
    BEZIER 连续过渡。控制点来自 cel_material 的返回值。

    起始那一套色也要在起始帧打上键（哪怕和建材质时的配色一样）：关键帧之前的时间用的都是
    第一个键的值，只在后面的帧打「夜晚」的话，前面所有帧就全成了夜晚。
    """
    ramp = ctl["tone"]
    tree = ramp.id_data
    for index, (name, col) in enumerate(zip(LOOK_ORDER, (deep, shadow, lit))):
        if col is None:
            continue
        element = ramp.elements[index]
        element.color = color(col)
        tree.keyframe_insert(element.path_from_id("color"), frame=frame)
    if fade is not None:
        if ctl.get("fade") is None:
            raise KeyError("这个材质建的时候没给 fade，没有可换的远景颜色")
        core.key_socket(ctl["fade"], frame, value=color(fade))
    set_interp(tree, frame, mode)
    return ctl

def attach_facet_aov(nt, aov_name=None):
    """给任意材质节点树补折面 AOV 输出（供合成器描线）。

    这是通用函数：程序化 cel_material 与导入的 VRM/MToon 材质都走这里，
    避免两份实现漂移。
    """
    name = FACET_AOV if aov_name is None else aov_name
    ensure_facet_aov()
    geo_n = nd(nt, "ShaderNodeNewGeometry", (-1100, -1000))
    # 法线占 ±0.3、对象随机值占 0.3~0.7：相加落在 0~1 之内不被钳住（钳住会丢区分度）。
    # 两个物体间的色差 ≈ 0.7·|Δ随机值|（平均 0.23），折痕 30° 约 0.16，都高于默认阈值
    half = nd(nt, "ShaderNodeVectorMath", (-900, -1000), operation="SCALE")
    put(half, 0, (geo_n, "Normal"))
    put(half, "Scale", 0.3)
    rnd = nd(nt, "ShaderNodeCombineXYZ", (-1100, -1200))
    ob_info = nd(nt, "ShaderNodeObjectInfo", (-1300, -1200))
    for ch in range(3):
        feed(nt, ob_info, "Random", rnd, ch)
    jitter = nd(nt, "ShaderNodeVectorMath", (-700, -1200), operation="MULTIPLY_ADD")
    put(jitter, 0, (rnd, "Vector"))
    put(jitter, 1, (0.4, 0.4, 0.4))
    put(jitter, 2, (0.3, 0.3, 0.3))
    shifted = nd(nt, "ShaderNodeVectorMath", (-500, -1000), operation="ADD")
    put(shifted, 0, (half, "Vector"))
    put(shifted, 1, (jitter, "Vector"))
    aov = nd(nt, "ShaderNodeOutputAOV", (1900, -900))
    aov.aov_name = name
    feed(nt, shifted, "Vector", aov, "Color")
    return aov


# ---------------------------------------------------------------------------
# 折面 AOV：供合成器描线
# ---------------------------------------------------------------------------

FACET_AOV = "facet"


def ensure_facet_aov(view_layer=None):
    """登记折面 AOV（幂等）。必须在建材质之前或之后都行，但要在创建 Render Layers 节点前。"""
    vl = view_layer or bpy.context.view_layer
    if FACET_AOV not in vl.aovs:
        aov = vl.aovs.add()
        aov.name = FACET_AOV
        aov.type = "COLOR"
    return vl.aovs[FACET_AOV]


SKIP_AOV = "ink_skip"


def ensure_skip_aov(view_layer=None):
    """登记「不描线」AOV（幂等）：发光小件往里写 1，post.setup_post 描线时把它们周围一圈的墨线抹掉。"""
    vl = view_layer or bpy.context.view_layer
    if SKIP_AOV not in vl.aovs:
        aov = vl.aovs.add()
        aov.name = SKIP_AOV
        aov.type = "VALUE"
    return vl.aovs[SKIP_AOV]


def mark_no_outline(node_tree):
    """让这个材质往「不描线」AOV 里写 1（AOV 没登记就先登记）。"""
    ensure_skip_aov()
    aov = nd(node_tree, "ShaderNodeOutputAOV", (440, -200))
    aov.aov_name = SKIP_AOV
    aov.inputs["Value"].default_value = 1.0
    aov.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    return aov


# ---------------------------------------------------------------------------
# 主光方向（轮廓光用）与灯光
# ---------------------------------------------------------------------------

_KEY_LIGHT_DIR = [0.35, 0.55, 0.76]      # 列表：aim_key_light 原地改写，建材质时读到的就是最新值
_KEY_LIGHT_USERS = []


def aim_key_light(direction, frame=None):
    """告诉所有带轮廓光的材质「主光在哪」。direction：指向主光的方向。

    frame 给了就按 CONSTANT 打关键帧（切镜头换主光方向），否则只改当前值。
    后建的材质直接读 _KEY_LIGHT_DIR，所以调用顺序不影响结果。
    """
    from mathutils import Vector

    from .core import set_interp
    d = Vector(direction).normalized()
    _KEY_LIGHT_DIR[:] = [d.x, d.y, d.z]
    for node in list(_KEY_LIGHT_USERS):
        try:
            tree = node.id_data
        except ReferenceError:          # 材质已被清掉（clear_all 之后）
            _KEY_LIGHT_USERS.remove(node)
            continue
        for i in range(3):
            node.inputs[i].default_value = d[i]
            if frame is not None:
                tree.keyframe_insert(node.inputs[i].path_from_id("default_value"), frame=frame)
        if frame is not None:
            set_interp(tree, frame, "CONSTANT")


def _sun_scale(col):
    """「读数增量」→ Blender 灯能量的换算系数。col 是十六进制 sRGB 或 0~1 的 sRGB 元组。

    读数增量 = 能量 ÷ π × 灯色亮度（÷ π 是漫反射的朗伯因子；读数按灯色的亮度加权）。
    所以系数 = π ÷ 灯色亮度：这样不管灯是什么颜色，白面正对它时读数就高 strength 这么多
    （实测：白 / 暖 / 纯红 / 蓝四种灯色读数都是 0.7991，期望 0.80）。
    """
    return math.pi / max(luminance(col), 0.05)


def make_sun(name, toward, strength=SUN, col="#ffffff", angle_deg=1.2, c=None, key_light=True):
    """平行光；toward 为「指向太阳」的方向。

    strength 是「读数增量」：白色漫反射面正对它时读数比只有环境光时高这么多（见文件头的量纲）。
    要改强度或打关键帧用 set_sun / key_sun，别直接写 lamp.data.energy——那是换算后的灯能量。
    key_light=True 时同步把主光方向告诉轮廓光（cel.aim_key_light）。
    """
    if key_light:
        aim_key_light(toward)
    light = bpy.data.lights.new(name, "SUN")
    light["reading_scale"] = _sun_scale(col)
    light.energy = strength * light["reading_scale"]
    light.color = color(col)[:3]
    light.angle = math.radians(angle_deg)
    ob = bpy.data.objects.new(name, light)
    ob.rotation_mode = "QUATERNION"
    ob.rotation_quaternion = sun_rotation(Vector(toward))
    return link(ob, c or scene().collection)


def set_sun(lamp, strength):
    """改平行灯的强度（不打关键帧）。strength 是读数增量，换算见 make_sun。

    用建灯时存下的换算系数，不从 lamp.data.color 反推：那个值已经是线性的，
    再喂给 color() 会被当成 sRGB 多转一次（实测能量因此多出 28%）。
    """
    lamp.data.energy = strength * lamp.data.get("reading_scale", math.pi)
    return lamp


def key_sun(lamp, frame, strength, mode="CONSTANT"):
    """在 frame 处给平行灯的强度打关键帧。切镜头换主光时两端都要打，理由同 key_look。"""
    set_sun(lamp, strength)
    core.key(lamp.data, "energy", frame)
    core.set_interp(lamp.data, frame, mode)
    return lamp


def make_point(name, loc, strength, col="#ffffff", radius=0.05, c=None):
    light = bpy.data.lights.new(name, "POINT")
    light.energy = strength
    light.color = color(col)[:3]
    light.shadow_soft_size = radius
    ob = bpy.data.objects.new(name, light)
    ob.location = loc
    return link(ob, c or scene().collection)
