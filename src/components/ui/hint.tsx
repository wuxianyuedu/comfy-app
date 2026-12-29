"use client";

import { cloneElement, type ReactElement, type ReactNode, useCallback, useRef } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";

/** Hint —— 「给一个控件配悬停提示」的全库唯一出口（规范 16 §16.2.3 P82 / shadcn `composition.md`：icon-only 与「悬停看解释」走 Tooltip，不走原生 `title=`）。
 * 不直接写 `<Tooltip>` 三件套：形态固定（Trigger 必用 Base UI 的 `render` prop 接管子元素，不用 `asChild`），逐点手写会在视图里长出几十份近似结构（§12.12 孪生判据）。原生 `title=` 的三个短板：读屏器支持长期不一致（Safari + VoiceOver 忽略，可见文案与可访问名两套）、显示延迟与样式不受主题控制、不能挂 kbd / 富文本。
 * §6.1 接缝：① 有可见文字的按钮不要给 `aria-label`（另写一份会撞 WCAG 2.5.3「label in name」）；② 纯图标按钮（`<X />`、`✕`、`⋮` 这类不含字母与数字的字形）传 `accessibleName`，本组件把 `label` 同时写进子元素 `aria-label`（自带则不覆盖）；③ 带字母或数字的就是可见文字（`A-`、`5×`、「错误」），一律不补名。禁用态 trigger 落在 disabled 元素上时不发指针事件、提示不弹，传 `wrap` 挂到锚点上才能说「为什么不能点」，代价是键盘聚焦不再触发（与原生 title= 一致，不算退化）。
 *
 * 形态（这三条决定「盒子会不会变」）：
 * 1. 提示文案一律渲染在浮层里（`TooltipContent`），可访问名另走 `accessibleName` 那条缝 ——
 *    名字与提示是两件事，别用「不渲染浮层」去避免重复。
 * 2. 提示是**悬停说明**，不带名字。所以 `Hint` 落在子元素内部时（#6171：日志行头那排级别按钮），
 *    trigger 变成那颗内层节点本身，名字仍来自按钮的可见文字 —— 不要为了「让 trigger 拿到名字」
 *    去补 `accessibleName`：那会让用例与读屏器都改用另一套名字。
 * 3. `wrap` 分两档，**由调用点说得清自己缺的是盒子还是宽度**：默认那层锚点 `display: contents`
 *    （子节点是纯 `span` / 函数式内容、自己不要盒子时用它，不生成盒子也就不会在按钮里多一份宽度）；
 *    子节点带 `flex-1` / `basis-0` / `w-full` 这类**布局类**时传 `wrapBox`，换成 `inline-flex` ——
 *    `display: contents` 的元素**不生成盒子**，`flex` / `width` 在它身上不生效，父容器会把子节点
 *    当独立项各自排布（实测：`flex-1 basis-0` 的分格塌回内容宽，ISSUE #6171）。
 * 副作用：`data-slot` 会被 trigger 接管（`data-slot="button"` → `"tooltip-trigger"`，同属性后写覆盖）；全库没有按 `[data-slot=button]` 取元素的样式或门禁，但按 `data-slot` 断言「是不是基元按钮」的用例要同时接受 `tooltip-trigger`。
 * 不要拿本组件当别的触发器的 `render` 承载体（ISSUE #1384）：`Hint` 只吃五个 props、不转发任意 props，而 menu / popover / select 的 Trigger 靠灌入自身触发 props（aria-haspopup / pointerdown / keyboard）接管子元素；`render={<Hint ...><Button/></Hint>}` 会把这串 props 丢在门口（按钮点不开浮层、aria-haspopup 也不在）。正确顺序是别的 trigger 在内、`Hint` 在外（两层 render 合并到同一子元素，互不吞并）；回归判据 `TopBar.test.tsx` 的 aria-haspopup 断言 + `e2e/top-bar-app-menu.spec.ts`。 */
export type HintProps = {
  /** 纯图标按钮：把 `label` 同时写进子元素的 `aria-label`（已有则不覆盖）。 */
  accessibleName?: boolean;
  /** 被提示的控件本身（`<Button>` 或做锚点的元素），必须是单个元素。 */
  children: ReactElement<{ "aria-label"?: string }>;
  /**
   * 提示文案。传 `undefined` / `""` / `false` 时整条提示不生效（不渲染浮层、
   * trigger 置 `disabled`）—— 这一档是给 `title={cond ? "说明" : undefined}`
   * 这类条件态调用点留的，调用处不必写两份 JSX。
   */
  label?: ReactNode;
  /** 弹出方向，默认 `top`。密集工具条上被裁切时按容器改档。 */
  side?: "top" | "bottom" | "left" | "right";
  /** 被提示的控件带 `disabled` 时置真：提示挂到外层锚点，禁用态也能弹。 */
  wrap?: boolean;
  /**
   * 与 `wrap` 同用：锚点换成 `inline-flex`（生成盒子）。子节点自己带布局类
   * （`flex-1` / `basis-0` / `w-full` …）时**必须**开 —— `display: contents` 的锚点不生成盒子，
   * 那些类在它身上不生效，`flex-1 basis-0` 的分格会塌回内容宽。不带布局类的子节点保持默认档
   * （锚点不占盒子，见文件头「形态」第 3 条）。
   */
  wrapBox?: boolean;
};

function isEmptyLabel(label: ReactNode): boolean {
  return label === undefined || label === null || label === "" || label === false;
}

const Hint = ({
  label,
  side = "top",
  accessibleName = false,
  wrap = false,
  wrapBox = false,
  children,
}: HintProps) => {
  const empty = isEmptyLabel(label);
  /* 补名只在「字符串文案 + 子元素没写 aria-label」时做：富文本 label 当名字
   * 会被读屏器整段念成长串，而已有 aria-label 是调用处更精确的判断。 */
  const autoName =
    accessibleName &&
    !empty &&
    typeof label === "string" &&
    children.props["aria-label"] === undefined
      ? label
      : null;
  /* `autoName` 为空时（不传 `accessibleName`，或调用处自带 `aria-label`）原样用子元素，
     不 clone —— 一次 cloneElement 就是一次无谓的元素替换（#6089）。 */
  // oxlint-disable-next-line no-clone-element -- 可访问名必须落在**子元素本身**上（外面套 span 不会给它名字），而调用处的入参不能改 —— clone 是唯一能把 aria-label 合并进任意子元素的写法（#6089 的取舍）
  const target = autoName === null ? children : cloneElement(children, { "aria-label": autoName });
  /* `wrap` 只多套一层锚点、不改子元素：可访问名已经在 `target` 上，两件事互不相干。
     此前这里另写了一份 `accessibleName` 逻辑（`wrap` 即 `accessibleName`），
     既与上面的 `autoName` 抢同一件事（两个默认值），又从来没真正把名字传下去。
     ISSUE #6171：`wrap` 的锚点默认 `display: contents`（见文件头「形态」第 3 条）——
     它只是把 trigger 挪出来的一层壳，不占盒子；子节点带布局类时由调用点传 `wrapBox`
     换成 `inline-flex`，因为 `contents` 的锚点不生成盒子、`flex-1` / `w-full` 在它身上不生效。 */
  /* `wrap` 且非 `wrapBox` 时，trigger 锚点是 `display: contents` 的壳 —— 它**不生成
   * 盒子**，浏览器的 `getBoundingClientRect()` 恒返回全 0（x=0, y=0, w=0, h=0）。
   * Base UI 的 Positioner 若直接拿它当定位锚点，会把气泡算到视口左上角（实测模式契约
   * 「必填 / 可选」那一排悬浮说明飘到窗口左上角）。保留 contents 壳承接 hover 与布局
   * （禁用按钮也能弹、不多占宽度），另把定位锚点指向壳里的真实子元素（有盒子）。 */
  const contentsAnchorRef = useRef<HTMLSpanElement | null>(null);
  const contentsAnchor = useCallback(() => resolveContentsAnchor(contentsAnchorRef.current), []);
  const useContentsAnchor = wrap && !wrapBox;
  const trigger = wrap ? (
    <span className={wrapBox ? "inline-flex" : "contents"} ref={contentsAnchorRef}>
      {target}
    </span>
  ) : (
    target
  );

  return (
    <Tooltip disabled={empty}>
      <TooltipTrigger render={trigger} />
      {empty ? null : (
        <TooltipContent anchor={useContentsAnchor ? contentsAnchor : undefined} side={side}>
          {label}
        </TooltipContent>
      )}
    </Tooltip>
  );
};

/**
 * 从 `display: contents` 的 trigger 壳解析出可用于定位的真实子元素（有盒子）。
 *
 * `contents` 壳本身不生成盒子、`getBoundingClientRect()` 恒为全 0，直接交给
 * Base UI Positioner 当锚点会把浮层摆到视口左上角。此函数把「承接 hover 的壳」
 * 与「参与定位的元素」拆开，供 `Hint` 作为 `TooltipContent` 的 `anchor` 回调。
 */
export function resolveContentsAnchor(anchor: HTMLElement | null): Element | null {
  return anchor?.firstElementChild ?? anchor;
}

export { Hint };
