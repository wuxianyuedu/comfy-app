"use client";
/* 节点的**展示层**换算（#6444 从 `workflow-utils.ts` 拆出）：包名启发式、便签标题、
 * 标题栏高度、伪毛玻璃兜底色、widget 值的渲染与标签修剪。纯函数，不碰图结构。 */
/* 纯模块级工具函数 —— 没有 JSX，也不用 React hook。 */
import { hexToRgba } from "./workflow-utils-color";
import { getCustomNodePackage } from "~/config/custom-nodes";
import { displayValue } from "~/lib/display-value";
import { trimFixed } from "~/lib/number-format";
import { TITLE_MAX, clampText } from "~/lib/text-clamp";
/* `rectToAnchor` 已迁到 `~/lib/dom-rect` 的 `rectToAnchorRect`
 * （规范 16 §16.2.4.41：「把活着的 DOMRect 冻成可存对象」只在一处定义）。
 * 本文件不再导出它 —— 迁移时连带检查过：唯一调用方是 `WorkflowStores`。 */

/* 元信息条里的一个小信息芯片。就是个带样式的 span ——
 * 不需要按钮语义（点了没有任何反应）。 */
export const KNOWN_PACKAGE_HEURISTIC: Record<string, string> = {
  SetNode: "efficiency-nodes",
  GetNode: "efficiency-nodes",
};

/** 解析工作流节点所属的包来源标签。判据顺序（第一个非空的胜出）：① `getCustomNodePackage(classType)` —— 由 `refreshCustomNodes()` 从磁盘自定义节点清单填充，有值时最准（确切目录名）；② `KNOWN_PACKAGE_HEURISTIC[classType]` 人工兜底；③ `properties.cnr_id` —— ComfyUI 盖的「本节点注册于注册表 X」印章（字面量 `"comfy-core"` 当作内建：ComfyUI 用它表示 `Extension` / `Preview3D` 这类内置 LiteGraph UUID 类）。
 *  ④ `(rgthree)` 后缀捷径 —— `Fast Groups Bypasser (rgthree)`、`Power Lora Loader (rgthree)` 等无论清单/cnr_id 状态如何都住在 `rgthree-comfy` 目录，后缀关键字与已登记包 `MAPPING` 的约定一致。
 *  全部落空时返回字面量 `"ComfyUI"` —— `PackageFooter` 把它当作「内建」的提示，整个标签都不显示。
 */
export function resolveNodePackage(
  classType: string,
  properties?: Record<string, unknown>,
): string {
  const fromManifest = getCustomNodePackage(classType);
  if (fromManifest !== undefined && fromManifest !== "") {
    return fromManifest;
  }
  const fromHeuristic = KNOWN_PACKAGE_HEURISTIC[classType];
  if (fromHeuristic !== undefined && fromHeuristic !== "") {
    return fromHeuristic;
  }
  const cnr = properties?.["cnr_id"];
  if (typeof cnr === "string" && cnr.length > 0 && cnr !== "comfy-core") {
    return cnr;
  }
  if (classType.includes("(rgthree)")) {
    return "rgthree-comfy";
  }
  return "ComfyUI";
}

/** ComfyUI 原生的 `frontend_only` 小胶囊（左下角）：节点 LiteGraph `properties.frontend_only === true` 时渲染，表示该节点的活全在浏览器前端干完、没有后端执行。
 *  它与「包来源」页脚是**并列**的另一个 UI 元素 —— 两者可同时在左下角出现，回答两个不同问题（「这个节点哪来的」与「它跑在服务端吗」）；样式对齐 ComfyUI 自己的暗色斜体标签。 */
export function extractNoteTitle(text: string, fallback?: string): string {
  let raw;
  if (fallback !== undefined && fallback.trim() !== "") {
    raw = fallback.trim();
    // 剥掉 ComfyUI 给某些转换流程烤进去的 "Note:" / "Note : " 前缀，
    // 免得渲染出来的标题栏回显成 "Note: Note: X"。
    raw = raw.replace(/^Note\s*[:：]\s*/i, "").trim();
    if (raw) {
      return raw;
    }
  }
  if (!text) {
    return "";
  }
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const match = /^#{1,3}\s+(?<heading>.+?)\s*$/.exec(line);
    if (match) {
      return match.groups?.["heading"] ?? "";
    }
  }
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) {
      return clampText(trimmed, { maxLength: TITLE_MAX });
    }
  }
  return "";
}

/** 纯注释型的节点 class type（没有输入/输出，也没有端口）。 */
export function isNoteType(classType: string): boolean {
  return classType === "Note" || classType === "MarkdownNote";
}

/* ── 标题栏高度 ──
 *  LiteGraph（及用它的 ComfyUI）给每个带标题的节点在**顶部**画一条固定的 `LiteGraph.NODE_TITLE_HEIGHT = 30` 栏。口径只此一处：原始归档里序列化的 `size: [w, h]` 是**主体内容**高度（30px 标题栏不含在 `size[1]` 里），真正渲染出的外框 = 内容高度 + NODE_TITLE_H = `size[1] + 30`。
 *  落点：`data.size.h` 存原始主体内容高度 = `size[1]`；React Flow 的 `style.height` = `size[1] + NODE_TITLE_H`；各渲染器主体用 `minHeight = data.size.h` 作内容下限，标题栏在它之上、属于 React Flow 外框。无标题的便签没有独立标题栏，其 React Flow 外框 = `size[1]`（不加）。 */
export const NODE_TITLE_H = 30;

/* ---------------------------------------------------------------------------
 *  伪「磨砂玻璃」层 —— **只在兜底时用，当前不渲染**。它在节点外框内画合成的彩色模糊色块、**一个真实像素都不采样**，因此 Chromium 那个小元素重复平铺的毛病（低缩放下便签被重复成 4/9/16 份）根本不会出现。
 *  它在两次「真背景模糊」尝试之间；线上现走 <NodeFrost>（ISSUE #4578 补充起改为**不透明底 + 模式着色**，不再 backdrop-filter 透采画布 —— 半透明毛玻璃的取样背影随悬停抬层变化、节点颜色跟着漂移）。保留一份是为了着色方案需要再换时能立刻切回来。
 * --------------------------------------------------------------------------- */
export function pseudoFrostPalette(modeColor: string | null) {
  const mode = modeColor ?? "#ec4899";
  return {
    primary: hexToRgba(mode, 0.45), // 模式色的主块
    secondary: hexToRgba(mode, 0.3), // 模式色的网点
    cool: "rgba(110, 145, 215, 0.32)", // 冷蓝「漏光」
    warm: "rgba(255, 255, 255, 0.10)", // 自上方来的光
    shadow: "rgba(0, 0, 0, 0.36)", // 未受光的角落
  };
}

/** 按 ComfyUI 的方式渲染 widget 值：
 *   - 数字 → 两位小数并去掉末尾的 0（如 1.00 → 1）
 *   - 布尔 → ✓ / ✕ 图标
 *   - 长字符串 → 原样返回，截断交给 CSS（完整文本留在 title 上）
 *   - 对象 → "{...}" */
export function renderWidgetValue(value: unknown): string {
  /* 缺值占位符只有一处定义（`~/lib/display-value`）—— 本函数负责的是
   * 「有值时怎么渲染」（布尔成 ✓/✕、小数去尾零…），「没有值时显示什么」
   * 不在这里再写一遍。 */
  if (value === undefined || value === null) {
    return displayValue(null);
  }
  if (typeof value === "boolean") {
    return value ? "✓" : "✕";
  }
  if (typeof value === "number") {
    /* 小数保留两位；整数不带小数点；去尾零（1.00 → 1）——
     * 这三件事各有出口（`~/lib/number-format`，规范 16 §16.2.4.54）。
     * 此前这里是 `(Math.round(v * 100) / 100).toFixed(2)` + 手写剥零，
     * 即**两层舍入**（先十进制舍、再二进制舍），在边界值上与直接 `toFixed`
     * 给出不同答案。 */
    if (value >= 10_000) {
      return String(value);
    }
    return trimFixed(value, 2) ?? displayValue(null);
  }
  if (typeof value === "string") {
    /* 像 "DaSiWa_Wan22_I2V_14B_SnatchKiss_v1.safetensors" 这样的文件名
     *  有 40+ 字符。这里**不做**硬截断了：截断搬到 CSS（消费方 <span> 上的
     *  `maxWidth: 480px`）。这样节点变宽时能显示完整文件名，
     *  完整文本也仍能从 `title` 拿到 —— 用固定字符数截断时，
     *  无论节点多宽都只会显示 "DaSiWa_Wan22_…"。 */
    return value;
  }
  if (Array.isArray(value)) {
    return "[…]";
  }
  if (typeof value === "object") {
    return "{…}";
  }
  // 剩余只可能是 bigint / symbol / function —— 均带自有 toString，与
  // String(value) 运行时一致（显式收窄以满足 no-base-to-string）。
  /* SAFETY: 类型断言已复核 */
  return (value as { toString(): string }).toString();
}

/** 「值单元格」的文字颜色：**未连线**取主档、**已连线**取低一档（值来自上游的信号）。两态取值交给主题 token（`--color-widget-value` / `-dim`）：暗色档是纯白（底色是深灰节点表面），浅色档不能照抄白（白底上会消失），所以不是一处写死的颜色。
 *  此前按 JS 类型分色（数字琥珀 / 字符串靛蓝 / 布尔绿红），值列比标签列还抢眼；现在类型信息交给行首端口圆点与类型徽章，值只有「亮 / 略暗」两档。 */
export function valueCellColor(value: unknown, connected = false): string {
  /* 空值不是「值」，仍单独压弱一档 —— 与有没有连线无关。 */
  if (value === undefined || value === null) {
    return "var(--color-ink-faintest)";
  }
  return connected ? "var(--color-widget-value-dim)" : "var(--color-widget-value)";
}

/** 与 WorkflowNode 的 widget 值同形，但去掉了所有按 classType / 键名的
 *  清洗 —— 子图没有 `class_type` 可以去问友好名字，而且它的输入本来就按
 *  `name`（与 `localized_name`）挑定了。这里只需按 JS 类型分色；
 *  父卡片上的单元格直接展示 ComfyUI 存下来的原始配对值。 */
export function renderSubgraphWidgetValue(value: unknown): string {
  if (value === undefined || value === null) {
    return displayValue(null);
  }
  if (typeof value === "boolean") {
    return value ? "✓" : "✕";
  }
  if (typeof value === "number") {
    /* 与 `renderWidgetValue` 同一档（`~/lib/number-format`）。 */
    if (value >= 10_000) {
      return String(value);
    }
    return trimFixed(value, 2) ?? displayValue(null);
  }
  if (typeof value === "string") {
    /* 与 `renderWidgetValue` 同理：**显示层面的截断交给 CSS**（`maxWidth:
     *  480px` + `text-overflow: ellipsis`）。这里**不做**数据截断 ——
     *  按固定字符数截断时，无论用户把节点拉多宽，长文件名都只能内联显示成
     *  "DaSiWa_Wan22_…"，与「值单元格要真的用上可用宽度」的要求相悖。
     *  完整文本仍能从 <span> 的 `title` 属性拿到。 */
    return value;
  }
  if (Array.isArray(value)) {
    return "[…]";
  }
  if (typeof value === "object") {
    return "{…}";
  }
  /* 走到这里的只剩 bigint / symbol / function —— 都不是子图里会出现的东西
   * （widget 值只会是上面几档），照旧给空串。这里原有一组 null 判断与类型联合，
   * 被上面两条分支吃干净了（`no-unnecessary-condition` 读成恒假），删掉后行为不变。 */
  return "";
}

/** 把原始的 `label` / `localized_name` 修剪成面向用户的键名。自定义 COMBO widget（KJNodes 之类）会把整份选项清单烤进标签（`"<键>: 选项1 | 选项2 | 选项3"`），很占地方，要剥掉。
 *  **但** BOOLEAN 开关的描述性标签（rgthree Settings 的 `"Model: True = 🟡 Safetensors | False = 🟣 GGUF"`）是**语义**不是选项清单 —— 它告诉读者开/关分别切到什么，必须原样保留（早先剥到只剩 `Model`，读起来像残缺标签；现在完整描述会渲染出来，由 widget 标签 span 上的 CSS 换行）。
 *  「Note: keep this secret」这类带冒号的普通句子同样原样保留。 */
export function sanitizeComboLabel(label: string | undefined | null): string {
  if (label === undefined || label === null || label === "") {
    return "";
  }
  const colon = label.indexOf(":");
  if (colon <= 0 || colon === label.length - 1) {
    return label.trim();
  }
  const tail = label.slice(colon + 1);
  /* 只有当尾部看起来像**多选项 COMBO 清单**时才剥：尾部还含 `=` 或 `|`，
   * 且**不是** BOOLEAN 描述（`true =` / `false =` 标记）。BOOLEAN 描述要保留，
   * 让完整标签进到布局里 —— 那里的 CSS 会让它换行而不是被裁掉。 */
  const isBooleanDescriptor = /\b(?:true|false)\s*=/i.test(tail);
  if (/[=|]/.test(tail) && !isBooleanDescriptor) {
    return label.slice(0, colon).trim();
  }
  return label.trim();
}
