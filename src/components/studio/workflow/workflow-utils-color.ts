"use client";
/* 分组框与节点用的**颜色换算**（#6444 从 `workflow-utils.ts` 拆出）：hex → rgba、
 * 提亮、混色、解析。纯算术，不依赖任何图结构或 React。 */
/* 纯模块级工具函数 —— 没有 JSX，也不用 React hook。 */
/* `rectToAnchor` 已迁到 `~/lib/dom-rect` 的 `rectToAnchorRect`
 * （规范 16 §16.2.4.41：「把活着的 DOMRect 冻成可存对象」只在一处定义）。
 * 本文件不再导出它 —— 迁移时连带检查过：唯一调用方是 `WorkflowStores`。 */

/* ── 分组框节点（ComfyUI 的 group / frame 矩形）──
 * 纯装饰：一个半透明填充、带彩色边框与标题芯片的矩形。它不带端口、
 * 也不拦截指针事件，因此落在真实图节点之后，点击直接穿过去。 */
export function colorToRgba(hex: string, alpha: number): string {
  const red = Number.parseInt(hex.slice(1, 3), 16);
  const green = Number.parseInt(hex.slice(3, 5), 16);
  const blue = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${red},${green},${blue},${alpha})`;
}

/** 把 #rgb / #rrggbb 颜色解析成 rgba() 字符串；输入畸形时回落到中性石板色。 */
export function hexToRgba(hex: string, alpha: number): string {
  let hexValue = (hex || "").trim();
  if (hexValue.startsWith("#")) {
    hexValue = hexValue.slice(1);
  }
  if (hexValue.length === 3) {
    hexValue = hexValue
      .split("")
      .map((char) => char + char)
      .join("");
  }
  if (hexValue.length < 6) {
    return `rgba(120,120,135,${alpha})`;
  }
  const red = Number.parseInt(hexValue.slice(0, 2), 16);
  const green = Number.parseInt(hexValue.slice(2, 4), 16);
  const blue = Number.parseInt(hexValue.slice(4, 6), 16);
  return `rgba(${red},${green},${blue},${alpha})`;
}

/** 把十六进制颜色按 `amt`（0..1）向白色混合 —— 让深色分组在暗色画布上
 *  也能给出可读的标题芯片。 */
export function lightenHex(hex: string, amt: number): string {
  let hexValue = (hex || "").trim();
  if (hexValue.startsWith("#")) {
    hexValue = hexValue.slice(1);
  }
  if (hexValue.length === 3) {
    hexValue = hexValue
      .split("")
      .map((char) => char + char)
      .join("");
  }
  if (hexValue.length < 6) {
    return hex;
  }
  let red = Number.parseInt(hexValue.slice(0, 2), 16);
  let green = Number.parseInt(hexValue.slice(2, 4), 16);
  let blue = Number.parseInt(hexValue.slice(4, 6), 16);
  red = Math.round(red + (255 - red) * amt);
  green = Math.round(green + (255 - green) * amt);
  blue = Math.round(blue + (255 - blue) * amt);
  return `rgb(${red},${green},${blue})`;
}

/** 把 #rgb / #rrggbb 解析成 [r,g,b]；输入畸形时回落到中性石板色。 */
export function parseHex(hex: string): [number, number, number] {
  let hexValue = (hex || "").trim();
  if (hexValue.startsWith("#")) {
    hexValue = hexValue.slice(1);
  }
  if (hexValue.length === 3) {
    hexValue = hexValue
      .split("")
      .map((char) => char + char)
      .join("");
  }
  if (hexValue.length < 6 || /[^0-9a-fA-F]/.test(hexValue)) {
    return [120, 120, 135];
  }
  return [
    Number.parseInt(hexValue.slice(0, 2), 16),
    Number.parseInt(hexValue.slice(2, 4), 16),
    Number.parseInt(hexValue.slice(4, 6), 16),
  ];
}

/** 把十六进制 `a`（**底色**，如节点画布色的主体）按系数 `t ∈ [0,1]` 向十六进制 `b`（**着色**，如节点角色色）混合，返回不透明的 `rgb(r,g,b)`：t=0 → 纯 `a`；t=1 → 纯 `b`；0<t<1 → 「半透明着色叠在底色上」的不透明等价形式（CSS 里 `rgba(着色, t)` 叠底色的效果预烘焙成实心 `rgb()`）。
 *  调用一律写成 `mixHex(底色, 着色, t)`；行为等价于 CSS `color-mix(in srgb, 底色 X%, 着色 Y%)`，其中 Y/(X+Y) ≡ t。 */
export function mixHex(colorA: string, colorB: string, ratio: number): string {
  const pa = parseHex(colorA);
  const pb = parseHex(colorB);
  const red = Math.round(pa[0] + (pb[0] - pa[0]) * ratio);
  const green = Math.round(pa[1] + (pb[1] - pa[1]) * ratio);
  const bl = Math.round(pa[2] + (pb[2] - pa[2]) * ratio);
  return `rgb(${red},${green},${bl})`;
}

/* 从 ComfyUI 图构建 ReactFlow 的边：每个形如 [nodeId, outputIndex] 的输入值都变成一条从该节点指向消费方的边。
 *  `targetHandle` 用输入字段名（ReactFlow 才能吸附到对应 Handle id，每个连接行都会渲染一个）；`sourceHandle` 用 "out:<输出名>"，线才落到节点底部按输出渲染的 Handle 上；描边颜色取自线上流动类型 —— MODEL→紫、CLIP→黄、LATENT→紫罗兰等，让画布读起来像一张忠实的 ComfyUI 图。 */
