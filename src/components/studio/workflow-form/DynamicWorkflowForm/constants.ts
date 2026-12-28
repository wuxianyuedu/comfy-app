import type { ControlKind } from "../../workflow/workflow-io";

/** 输入框基础样式，与同列的数字步进器 / 下拉触发器同款：`bg-subtle` 底色 +
 *  `border-border-strong` 描边。只靠 `bg-canvas-deep` 无描边时，嵌在
 *  `bg-panel-deep`（深色下同值）的库端 IO 预览面板里整只输入框会消失，
 *  只剩焦点环才看得出它有框。圆角、内边距、字号与行高不变。
 *  `resize-none` 是刻意的：固定高度，出现 webkit 缩放把手会破坏紧凑节点的
 *  行高对齐。 */
export const inputCls =
  "nodrag nopan w-full resize-none rounded-md border border-border-strong bg-subtle p-2.5 text-2xs leading-relaxed text-ink-soft outline-none transition-colors placeholder:text-ink-placeholder focus:ring-1 focus:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50";

/** 按控件类型的强调色 —— 镜像画布端口配色。
 *
 *  「段头」与「组合参数圆点」也取这里的取值（`GroupedControls` 的圆点此前是
 *  写死的 `#FF9C5B`，与 `ACCENT.text` 同值却各写一份 —— 同一层语义两处定义，
 *  改配色必漏一处）。 */
export const SECTION_ACCENT = "#FF9C5B"; /* = ACCENT.text：文本类段头 */
export const PIN_ACCENT = "#5BC6FF"; /* = ACCENT.link：连线条目段头 */
export const ACCENT: Record<ControlKind, string> = {
  image: "#5BE3C4",
  textarea: "#FF9C5B",
  text: "#FF9C5B",
  select: "#8B7CFC",
  switch: "#67E89D",
  int: "#B584FF",
  float: "#FFD571",
  link: "#5BC6FF",
};
