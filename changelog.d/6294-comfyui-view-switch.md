## Added

- **ComfyUI 视图内加「日志界面 ↔ 网页界面」切换（#6294）**：在侧栏选中 ComfyUI 后，
  顶栏「ComfyUI」标题右侧放一枚切换按钮，在「ComfyUI 日志界面」（主应用里的 ComfyUI
  页）与「ComfyUI 网页界面」（内嵌 iframe 页签）之间一键来回，不必为看网页另外占一个
  临时页签。这一枚只在 ComfyUI 视图出现（不是所有界面都显示），ComfyUI 网页页签也不再
  进侧栏「临时页签」组。
  按钮文案说的是**按下去会去哪**（日志页上给「打开 ComfyUI 网页」、网页上给
  「返回 ComfyUI 界面」）；页签已开着时只切不重载，页还没开过时当场开出来（与「打开查看」
  同一份页签参数、同 id 不叠重复页签）；后端未运行且页没开过则按钮禁用并说明先启动。
  浏览器 / dev 形态没有内嵌页签可切，按钮不渲染。
  判据在 `src/lib/shell/comfyui-view-switch.ts`，视图在
  `src/components/studio/ComfyuiViewSwitch.tsx`（FR-CU-06）。
