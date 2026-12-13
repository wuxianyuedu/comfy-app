## Fixed

- **画布缩放控件（React Flow `<Controls>`）的无障碍名不再是库内置英文**（#6422）：两处画布（项目画布 / 工作流画布）把同一份中文 `ariaLabelConfig`（放大 / 缩小 / 适应视图 / 切换交互）挂到 `<ReactFlow>` 上 —— `ariaLabelConfig` 是 `ReactFlowProps` 的 prop，`<Controls>` 自己从 store 读、不接它；工作流画布保持 `showInteractive={false}`，多出的那条 `controls.interactive.ariaLabel` 只作用于被隐藏的按钮，不多出可见项。常量末尾的 `satisfies ReactFlowProps["ariaLabelConfig"]` 让键名写错在 tsc 就是类型错，同批补接线与中文值用例。
