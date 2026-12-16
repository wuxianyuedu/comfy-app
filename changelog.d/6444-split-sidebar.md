## Changed

- **拆文件第二十四刀：`ui/sidebar.tsx` 825 → 六份**。
  - `sidebar-context.tsx`（82 行）：**契约层** —— cookie 键与宽度变量（宽度取自
    `~/lib/layout-budget` 的账）、开合态形状 `SidebarContextProps`，以及 `useSidebar`。
  - `sidebar-provider.tsx`（173 行）：**开合态编排** —— 宽窄窗判据、会话表态、cookie 持久化、
    ⌘/Ctrl+B 快捷键，以及 `data-narrow` 的可观测出口。
  - `sidebar-frame.tsx`（278 行）：**框架件** —— 侧栏本体（三 `variant` × 三 `collapsible`）、
    开关按钮、拖拽轨道、内嵌主区，以及头 / 尾 / 分隔 / 输入。
  - `sidebar-group.tsx`（155 行）：**分组与列表骨架** —— 内容区 / 分组 / 分组标题与动作 /
    菜单容器 / 菜单项。
  - `sidebar-menu.tsx`（282 行）：**菜单件** —— 按钮及其尺寸变体、动作、徽标、骨架、二级菜单。
  - `sidebar.tsx`（11 行）：入口 —— 原样转出前五份，消费方路径与出口名零改动。

  依赖方向单一：Provider 与各呈现件都只认契约层，契约层不认任何人。

## Fixed

- **三条挂账归零**：`max-lines` 1 份；`react/function-component-definition` 19 处（19 个组件改成
  `const X = ({…}) => {…}`；拆后最大一份 282 行，改动不再撞 R5 收缩棘轮）；`filename-case`
  随文件命名一并归零 —— **`ui/` 这一层 R1 要 kebab-case**，所以拆出来的五份直接叫
  `sidebar-context` 这一族，两条规则在这一层不冲突。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
