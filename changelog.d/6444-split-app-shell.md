## Changed

- **拆文件第三十三刀：`studio/AppShell.tsx` 799 → 两份**。
  - `AppShellSidebarProjects.tsx`（395 行）：**侧栏「项目」分组** —— 打开态胶片的三段 class、
    分组条目形状 `SidebarProject`，以及入口行折叠面板 + 项目行（打开态 / 关页签 / 右键菜单 /
    改名 / 删除）。菜单与对话框走 Portal，DOM 位置不影响呈现，所以整组连同它自己的状态一起搬。
  - `AppShell.tsx`（440 行）：外壳本体 —— props、全局命令面板与快捷键、`Sidebar` 骨架、
    `TopBar` 与内容列（主内容 + iframe 页签同列显隐），并把拆出去的两件原样再导出。

## Fixed

- **三条挂账归零**：`max-lines` 1 份、`react/function-component-definition` 2 处
  （两个组件都改成 `const X = (…) => {…}` 形态）。`unicorn/filename-case` 按既有裁决留账
  （`src/components/**` 的 `.tsx` 由 R1 要求 PascalCase），新文件同批登记。

## 顺带

- `tests/icon-single-source.test.ts` 的「不再手写 `<svg>`」那条改成**按族**判：外壳的图标用法
  拆到了两份文件里，判据问的是「这几处界面有没有手写 svg、有没有引用共享 `CanvasGlyph`」。
