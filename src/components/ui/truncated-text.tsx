"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Hint } from "~/components/ui/hint";
import { observeElementResize } from "~/lib/dom/shared-resize-observer";

/**
 * TruncatedText —— 「文字被截成省略号」的**唯一实现**（ISSUE #3790）。
 *
 * ## 它解决什么
 *
 * 视图里到处是 `truncate`（单行截断）：模型名、端点、文件路径、任务名、预设名……
 * 截断本身是对的（窄列里必须让位），但**截断之后用户就再也读不到完整内容**了 ——
 * 而原生 `title=` 又被 P88 判为违规（悬停提示一律走 `~/components/ui/hint` 的
 * `<Hint label=…>`），于是全库留下了「一堆点、且完全不知道为什么」的形态。
 *
 * ## 口径（四条）
 *
 * · **只在真的被截断时出提示**：`scrollWidth - clientWidth > 1`（留 1px 容差，避开
 *   亚像素抖动让提示忽隐忽现）。没截断时**连 `Hint` 都不挂**（不是「挂上再禁用」）——
 *   每套 Tooltip 基元都有自己的状态接线与原生监听器，密集列表里这是可观的固定成本
 *   （#6072：144 行 × 3 处 = 432 套，切页签单次 script 141ms）。
 * · **提示里是完整原文**（不是截断后的片段）；长路径靠气泡自带的 `wrap-anywhere`
 *   断行，不撑破浮层。
 * · **不改变布局**：承载文字的就是调用点原本那个元素（类名原样传进来），`Hint` 走
 *   Base UI 的 `render` prop 接管**同一个**元素，不额外套一层 DOM，flex/grid 里的
 *   收缩行为与截断表现逐字不变。
 * · **可访问性**：完整原文始终在 DOM 里（读屏器读到的是全文，不是省略号）；提示是
 *   **补充**，不是唯一入口。
 *
 * ## 用法
 *
 * ```tsx
 * <TruncatedText className="text-ink truncate text-sm">{model.name}</TruncatedText>
 * ```
 *
 * `children` 必须是**纯文本**（提示里原样显示它）—— 需要富文本时不要用这个组件。
 */
export type TruncatedTextProps = {
  /** 完整文案（**纯文本**：提示里原样显示它，所以不能传节点）。 */
  children: string;
  /** 承载文字的元素的类名（一般带 `truncate` / `line-clamp-*`）。 */
  className?: string;
};

/** 「被截掉」的判定：内容宽度超出容器宽度（留 1px 容差，避开亚像素抖动）。 */
function isClipped(el: HTMLElement): boolean {
  return el.scrollWidth - el.clientWidth > 1;
}

const TruncatedText = ({ children, className }: TruncatedTextProps) => {
  const ref = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    setClipped(isClipped(el));
  }, []);

  useEffect(() => {
    measure();
    const el = ref.current;
    /* jsdom 与老浏览器没有 `ResizeObserver`：此时量一次就定住（与 `use-element-box`
     * 的退化口径同款），不额外退化 —— 「没量出来」与「没截断」在读数上分不开，
     * 而提示本来就只是补充。 */
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    /* 观察承载元素自身：容器宽度变了（窗口缩放、侧栏折叠、面板展开）要重判
     * 一次。共享 observer + 一批一次 rAF（#5131）：N 个读数点不再各自持有
     * 观察者与帧调度；rAF 隔离仍保留（量完 setState 改布局会同帧再触发观察）。 */
    return observeElementResize(el, measure);
  }, [measure]);

  const text = (
    <span className={className} ref={ref}>
      {children}
    </span>
  );

  /* **没被截断就不挂 Tooltip**（#6072）。此前是「永远渲染 `Tooltip.Root/Trigger`，
   * 只在没截断时把 label 置空、由 `Tooltip disabled` 关掉弹层」—— 弹层确实不弹，
   * 但**基元本身照样挂载**：一遍 `useState`/`useSyncExternalStore` 接线、三个冒泡
   * 阶段的原生监听器。一个页面 144 行 × 3 个 TruncatedText = 432 套，页面里
   * `[data-slot="tooltip-trigger"]` 实测 1213 个，切过去单次 script 141ms；同一
   * 口径下不挂这些基元的页面是 21ms。
   *
   * 代价是「先没截断、之后被截断」这一档要重挂一次：走的就是上面那条
   * `observeElementResize` → `setClipped(true)` 的路径，尺寸变化本来就会触发它。
   * 反过来方向（截断 → 不再截断）直接退化成裸 span，不会留下悬空的浮层。
   *
   * 注意 `clipped` 首帧恒为 `false`（挂载后才量）——这不是退化：首帧本来就没法
   * 判断，量完同一提交周期内就会按需挂上。 */
  if (!clipped) {
    return text;
  }

  return <Hint label={children}>{text}</Hint>;
};

export { TruncatedText };
