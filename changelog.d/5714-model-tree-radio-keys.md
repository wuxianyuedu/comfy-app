## Fixed

- **测试模型：模型树补齐单选组键盘契约**（#5714）：树声明了 `radiogroup` /
  `radio`，但没有方向键导航与 roving tabindex —— 模型多时用户只能按 Tab 逐行
  穿过所有叶子。
- 现在整棵树只有一个 Tab 停点（当前选中叶子；没有可见选中时第一片可见叶子
  兜底）；ArrowUp / ArrowDown / ArrowLeft / ArrowRight 在可见叶子间移动并
  同时选中（选择跟随焦点），Home / End 到首尾。
- 分组展开 / 折叠按钮不在 `[role=radio]` 集合里，仍按 Tab 顺序可达；方向键
  不抢它们的焦点，折叠组内的叶子不参与方向键遍历。
- 回归判据：`ModelTestTree.test.tsx` 新增 roving tabindex（选中叶子唯一 0、
  其余 -1、无选中时第一片兜底）与方向键 / Home / End / 回绕 / 非方向键放行。
