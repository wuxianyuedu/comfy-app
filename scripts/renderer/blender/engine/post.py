"""合成器后期：5.3 起合成器是「效果栈」，每个效果引用一棵合成节点树。

这里做两件事，顺序固定：先描线，再叠辉光（辉光会把线晕开，反过来线就是糊的）。
调色、暗角、颗粒、淡入淡出交给最后的编码一步（ffmpeg），不在这里做——
那几样改起来频繁，放在编码阶段改完几秒就能看，不必重渲。
"""

import math

import bpy

from . import cel, core

_INK = "#3a1620"


def setup_post(name="anime_post", bloom=None, outline=None, line_texture=None, line_pressure=True):
    """建一个合成效果并挂到场景上。返回控制点（可给线宽打关键帧）。

    bloom=(阈值, 强度, 尺寸 0..1, 质量 High/Medium/Low)。
    outline=dict(width_px, lo=0.06, hi=0.14, color, opacity=1.0)：给写了折面 AOV 的物体描线
    （cel.cel_material(facet=...)，要先 cel.ensure_facet_aov()）。线只出现在两种地方：
    同一物体上法线夹角够大的折痕，和两个物体（或物体与背景）的交界。
    width_px 是像素宽度：特写 2.0 左右，远景 1.0 左右，用 key_outline() 按镜头切。
    """
    sc = bpy.context.scene
    eff = sc.compositor_effects.new(name=name)
    tree = bpy.data.node_groups.new(name, "CompositorNodeTree")
    # 新建的合成树默认不允许进效果栈。不开这个开关，效果会被静默跳过：
    # 不报错、图也照常出来，只是什么都没做。
    tree.allow_usage_in_scene_compositor_effect = True
    tree.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    eff.node_group = tree
    rl = tree.nodes.new("CompositorNodeRLayers")
    out = tree.nodes.new("NodeGroupOutput")
    image = rl.outputs["Image"]
    ctl = {"tree": tree, "effect": eff, "line_width": None}

    if outline is not None:
        if cel.FACET_AOV not in rl.outputs:
            raise RuntimeError(f"视图层没有 {cel.FACET_AOV!r} 这个 AOV：先调 cel.ensure_facet_aov()，"
                               "再给要描线的材质传 facet=")
        width = outline.get("width_px", 2.0)
        lo, hi = outline.get("lo", 0.45), outline.get("hi", 0.70)
        ink = core.color(outline.get("color", _INK))
        opacity = outline.get("opacity", 1.0)

        facet = rl.outputs[cel.FACET_AOV]
        # 用梯度幅值（Sobel）而不是「原值 − 模糊值」：后者在边缘正好落在像素中心时差值趋近 0，
        # 描出来的环是虚线。Sobel 只看两侧差多少，与边缘落在像素的哪里无关。
        sobel = tree.nodes.new("CompositorNodeFilter")
        sobel.inputs["Type"].default_value = "Sobel"
        tree.links.new(facet, sobel.inputs["Image"])
        sep = tree.nodes.new("CompositorNodeSeparateColor")
        tree.links.new(sobel.outputs["Image"], sep.inputs[0])
        # 三个通道取最大：折痕只改了某一两个通道时也能描上
        strong = cel.math_node(tree, "MAXIMUM", (sep, 0), (sep, 1), loc=(-400, -300))
        strong = cel.math_node(tree, "MAXIMUM", (strong, "Value"), (sep, 2), loc=(-300, -300))
        mask = cel.map_range(tree, (strong, "Value"), lo, hi, 0.0, 1.0, "SMOOTHSTEP", loc=(-200, -300))
        mask_out = (mask, "Result")
        skip_out = rl.outputs.get(cel.SKIP_AOV)
        if skip_out is not None:
            # 发光小件周围不描线：它们不写折面 AOV，叠在有折面值的背景前会被当成一条折边描上黑圈。
            # 把「不描线」通道向外扩一圈（盖住落在它两侧的边缘像素），取反后乘到线的遮罩上
            halo = tree.nodes.new("CompositorNodeDilateErode")
            tree.links.new(skip_out, halo.inputs["Mask"])
            halo.inputs["Size"].default_value = max(2, int(width) + 3)
            keep = cel.math_node(tree, "SUBTRACT", 1.0, (halo, "Mask"), clamp=True, loc=(-100, -420))
            mask_out = (cel.math_node(tree, "MULTIPLY", mask_out, (keep, "Value"), loc=(0, -360)), "Value")
        # Sobel 本身给出约 2 px 宽的脊；再粗就按整像素向两侧扩，最后轻模糊抗锯齿
        widen = tree.nodes.new("CompositorNodeDilateErode")
        cel.feed(tree, mask_out[0], mask_out[1], widen, "Mask")
        widen.inputs["Size"].default_value = max(0, int((width - 2.0) / 2.0 + 0.5))
        soften = tree.nodes.new("CompositorNodeBlur")
        soften.inputs["Size"].default_value = (0.7, 0.7)
        cel.feed(tree, widen, "Mask", soften, "Image")
        fac = (soften, "Image")
        # 线压感（L3 路线 2-lite）：强对比轮廓吃更多墨、弱边收淡 —— 线在画面里不再均匀。
        # 用同一份 Sobel 幅值做权重（不需要新 pass），是曲率调制的低风险近似。
        # 1080p 实测比干净档贵约 38%（超过 15% 预算）⇒ 只挂在显式样式档（漫画/速写），默认干净档关闭。
        if line_pressure:
            pressure = cel.map_range(
                tree, (strong, "Value"), lo * 1.15, hi * 1.9, 0.6, 1.0, "SMOOTHSTEP", loc=(-200, -520)
            )
            fac = (cel.math_node(tree, "MULTIPLY", (soften, "Image"), (pressure, "Result"), clamp=True, loc=(-50, -460)), "Value")
            ctl["line_pressure"] = pressure
            # 逐像素线宽（路线 2-lite）：第二档更宽的遮罩，按曲率代理（Sobel 幅值）混入 ——
            # 凸/强边更粗、弱边更细。只是线宽随内容变化的近似，不是逐顶点曲率。
            wide = tree.nodes.new("CompositorNodeDilateErode")
            cel.feed(tree, mask_out[0], mask_out[1], wide, "Mask")
            wide.inputs["Size"].default_value = max(1, int((width - 2.0) / 2.0 + 0.5) + 1)
            wide_soft = tree.nodes.new("CompositorNodeBlur")
            wide_soft.inputs["Size"].default_value = (0.7, 0.7)
            cel.feed(tree, wide, "Mask", wide_soft, "Image")
            width_mix = tree.nodes.new("ShaderNodeMix")
            width_mix.data_type = "RGBA"
            cel.feed(tree, pressure, "Result", width_mix, 0)
            tree.links.new(soften.outputs["Image"], width_mix.inputs[6])
            tree.links.new(wide_soft.outputs["Image"], width_mix.inputs[7])
            fac = (width_mix, "Result")
            ctl["line_pressure"] = pressure
            # 逐像素线宽（路线 2-lite）：第二档更宽的遮罩，按曲率代理（Sobel 幅值）混入 ——
            # 凸/强边更粗、弱边更细。只是线宽随内容变化的近似，不是逐顶点曲率。
            wide = tree.nodes.new("CompositorNodeDilateErode")
            cel.feed(tree, mask_out[0], mask_out[1], wide, "Mask")
            wide.inputs["Size"].default_value = max(1, int((width - 2.0) / 2.0 + 0.5) + 1)
            wide_soft = tree.nodes.new("CompositorNodeBlur")
            wide_soft.inputs["Size"].default_value = (0.7, 0.7)
            cel.feed(tree, wide, "Mask", wide_soft, "Image")
            width_mix = tree.nodes.new("ShaderNodeMix")
            width_mix.data_type = "RGBA"
            cel.feed(tree, pressure, "Result", width_mix, 0)
            tree.links.new(soften.outputs["Image"], width_mix.inputs[6])
            tree.links.new(wide_soft.outputs["Image"], width_mix.inputs[7])
            fac = (width_mix, "Result")
            # 笔压方向（taper 近似）：把描边遮罩向右下平移 1px 后与原遮罩取亮（UNION），
            # 线在右下侧变厚、左上侧保持细 —— 形成「起笔/收笔」的视觉重量差，不做逐顶点曲率。
            shift = tree.nodes.new("CompositorNodeTranslate")
            shift.inputs["X"].default_value = 1.0
            shift.inputs["Y"].default_value = 1.0
            cel.feed(tree, soften, "Image", shift, "Image")
            thick = tree.nodes.new("ShaderNodeMix")
            thick.data_type = "RGBA"
            thick.blend_type = "LIGHTEN"
            thick.inputs[0].default_value = 1.0
            cel.feed(tree, soften, "Image", thick, 6)
            tree.links.new(shift.outputs["Image"], thick.inputs[7])
            fac = (thick, "Result")
        if opacity < 1.0:
            atten = cel.math_node(tree, "MULTIPLY", fac, opacity, loc=(-100, -300))
            fac = (atten, "Value")
        # 线条强度「呼吸」（L3 画面表现）：线宽插座是 IntPixel（只能整数），
        # 所以手绘感做在**强度的浮点通道**上：每帧给遮罩乘一个 0.88~1.0 的确定性抖动。
        boil = tree.nodes.new("ShaderNodeMath")
        boil.operation = "MULTIPLY"
        boil.inputs[1].default_value = 1.0
        cel.feed(tree, fac[0], fac[1], boil, 0)
        fac = (boil, "Value")
        ctl["boil"] = boil.inputs[1]
        ink_layer = None
        if line_texture is not None:
            # 干笔质感：墨色乘一张程序化噪声（静态纸纹），线在纸面上有深浅而非整条均匀。
            tex = tree.nodes.new("CompositorNodeImage")
            tex.image = line_texture
            tex_ink = tree.nodes.new("ShaderNodeMix")
            tex_ink.data_type = "RGBA"
            tex_ink.blend_type = "MULTIPLY"
            tree.links.new(tex.outputs["Image"], tex_ink.inputs[7])
            tex_ink.inputs[0].default_value = 1.0
            cel.put(tex_ink, 6, ink)
            ink_layer = tex_ink.outputs[2]
        paint = tree.nodes.new("ShaderNodeMix")
        paint.data_type = "RGBA"
        cel.feed(tree, fac[0], fac[1], paint, 0)
        cel.feed(tree, rl, "Image", paint, 6)
        if ink_layer is None:
            cel.put(paint, 7, ink)
        else:
            tree.links.new(ink_layer, paint.inputs[7])
        image = paint.outputs[2]
        ctl["line_width"] = widen.inputs["Size"]
        ctl["line_mask"] = mask

    if bloom is not None:
        thr, strength, size, quality = bloom
        glare = tree.nodes.new("CompositorNodeGlare")
        glare.inputs["Type"].default_value = "Bloom"
        glare.inputs["Quality"].default_value = quality
        glare.inputs["Threshold"].default_value = thr
        glare.inputs["Strength"].default_value = strength
        glare.inputs["Size"].default_value = size
        tree.links.new(image, glare.inputs["Image"])
        image = glare.outputs["Image"]

    tree.links.new(image, out.inputs[0])
    sc.render.use_compositing = True
    return ctl


def boil_lines(ctl, frames, amount=0.12, seed=1):
    """线条深浅的逐帧确定性呼吸（L3）：幅度 0.88~1.0，避免整数线宽的逐帧跳变闪烁。
    同一作业每次渲染结果一致（帧号正弦，无随机数）。"""
    if ctl.get("boil") is None:
        return ctl
    for frame in range(1, frames + 1):
        wobble = 0.5 * math.sin((frame + seed) * 1.7) + 0.5 * math.sin((frame + seed) * 0.37)
        core.key_socket(ctl["boil"], frame, 1.0 - abs(wobble) * amount)
    ctl["boil"].default_value = 1.0
    return ctl


def key_outline(ctl, frame, width_px, mode="CONSTANT"):
    """在 frame 处切换线宽（像素）。切镜头时换：特写粗、远景细。

    实际宽度是 2 px 的 Sobel 脊再按整像素向两侧扩：1.6~3 → 2 px，3.5~5 → 4 px，5.5~7 → 6 px。
    """
    if ctl.get("line_width") is None:
        raise RuntimeError("setup_post 没有传 outline，没有可切换的线宽")
    sock = ctl["line_width"]
    sock.default_value = max(0, int((width_px - 2.0) / 2.0 + 0.5))
    core.key_socket(sock, frame)
    core.set_interp(ctl["tree"], frame, mode)
    return ctl
