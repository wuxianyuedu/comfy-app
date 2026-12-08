## Added

- **标题栏加「主应用 ↔ ComfyUI 网页」切换（#6294）**：桌面壳顶部标题栏左侧常驻一枚
  切换按钮，在「ComfyUI 日志界面」（主应用里的 ComfyUI 页）与「ComfyUI 网页界面」
  （内嵌 iframe 页签）之间一键来回，不必为看网页另外占一个临时页签。
  按钮文案说的是**按下去会去哪**（日志页上给「打开 ComfyUI 网页」、网页上给
  「返回主应用」）；页签已开着时只切不重载，页还没开过时当场开出来（与「打开查看」
  同一份页签参数、同 id 不叠重复页签）；后端未运行且页没开过则按钮禁用并说明先启动。
  浏览器 / dev 形态没有这条标题栏，按钮不渲染。
  判据在 `src/lib/shell/title-bar-derive.ts`，视图在
  `src/components/studio/TitleBarShellSwitch.tsx`（FR-CU-06）。
