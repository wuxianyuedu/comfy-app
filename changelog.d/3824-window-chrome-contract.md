## Fixed

- **全应用窗口 chrome 形态统一：主窗口与整屏路由页的标题行收敛到同一份样式契约**（ISSUE #3824，方案 B 契约收敛）：
  - `src/lib/full-screen-layer.ts` 新增并导出 `WINDOW_CHROME_CLASS`（`h-title-bar` +
    `relative z-chrome` + `bg-sidebar/40` + `border-border` + `border-b` + `px-2` +
    `shrink-0` + `select-none`）与 `CHROME_LAYOUT_FULL`（值 `"full"`）；两枚都由
    `TITLE_BAR_HEIGHT_CLASS` / `TITLE_BAR_CHROME_CLASS` 派生，改一处两形态跟着一起。
  - `TitleBar.tsx`（主窗口，`x=侧栏右缘`）与 `WindowTitleBar.tsx`（整屏路由页，
    `x=0`）都改用 `WINDOW_CHROME_CLASS`。此前 `WindowTitleBar` 写作
    `bg-panel border-border-subtle`，比主窗口的 `bg-sidebar/40 border-border`
    亮一档；切页那一帧那 160px 左段的异色带突然出现 / 消失——就是 #3807 收口后
    用户看到的跳变。色差消失，规则也从此只有一份。
  - `ShellFullPage.tsx` 的 `data-shell=""` 换成 `data-chrome-layout="full"`：
    旧标记同时承担「壳的形态标签」与「globals.css 侧栏让位规则的选中前缀」两件事，
    语义含糊。新名字只说布局形态——「此处没有侧栏，故横条全宽」；让位规则一并删除
    （见下）。
  - `globals.css` 删除 `[data-shell] [data-slot="sidebar-container"] { top:
    var(--spacing-title-bar); height: calc(100svh - var(--spacing-title-bar)); }`
    那条让位规则。真跑命中统计为 0：`Sidebar` 只在 `AppShell.tsx:482` 渲染，
    整屏页子树（404 / error / global-error / loading）里没有它；Portal 类浮层
    默认落 `document.body`，同样不在 `[data-shell]` 之下。这条规则在 ISSUE #3807
    把主窗口挪走之后就已经是死码，#3824 一并收掉。
  - `use-overlay-boundary.ts` 补注释：两种壳形态的顶部条**同为 36px**、同源
    `WINDOW_CHROME_CLASS`，让位量**不需要按形态分支**。防止后人误加分支。
  - 测试与门禁：
    - `full-screen-layer.test.ts` 加一段 chrome 契约断言（成员齐、曾漂移的
      `bg-panel` / `border-border-subtle` 不许回来、`CHROME_LAYOUT_FULL === "full"`）；
    - `WindowTitleBar.test.tsx` 加「整屏页 chrome 与主窗口同源」+ 「三颗
      `button[data-no-drag]` 仍在」；
    - `ShellTabs.test.tsx` 加「主窗口标题行取同一份 chrome 契约」+ 反向断言主
      窗口既不打 `data-shell` 也不打 `data-chrome-layout`；
    - `e2e/shell-title-bar-alignment.spec.ts` 从两形态（浏览器 / 主窗口壳）扩到
      三形态（加整屏页壳态），比高度、`backgroundColor` / `borderBottomColor`
      computedStyle、按钮最右缘 x、`button[data-no-drag]` 计数；
    - `e2e/overlay-boundary.spec.ts` 补整屏页壳态的锚定浮层让位回归（走 not-found
      上的「关闭」按钮 tooltip，#1377 同判据）。
  - 明确不做（本单口径）：不给登录 / 错误 / 404 页加侧栏骨架（那是方案 C，
    产品语义不成立）；不回退 #3807 的主窗口标题行摆放；不动 #310 无边框窗口能力
    （拖拽区、双击最大化、三颗按钮、`z-chrome` 层级、`TooltipProvider` 全部保留）；
    不改浏览器 / dev 形态（整屏页在非壳态仍不渲染标题行）；不动 `--spacing-title-bar`
    的数值（`full-screen-layer.ts` 与 `check-title-bar-clearance.cjs` 靠它反向核对）。
  - `docs/DESIGN.md`：`--spacing-title-bar` 那行改口径为「`TitleBar` / `WindowTitleBar`
    样式与几何由 `WINDOW_CHROME_CLASS` 同一份契约给出（#3824）」；「壳态几何」一节
    补上第三种形态（整屏页壳态）与统一契约的说明，并解释旧 `data-shell` 让位规则
    的删除依据。
