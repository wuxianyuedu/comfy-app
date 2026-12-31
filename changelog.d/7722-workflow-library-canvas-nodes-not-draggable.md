## Fixed

- 工作流库「编辑对外参数」画布（`WorkflowLibraryCanvas`）的三列节点不再可拖动：此前开着全局
  `nodesDraggable` + `nodeDragThreshold` + `onNodeDragStop` 把位置吸附回布局，拖动本身只让卡片
  在拖动过程中短暂错位。现在节点一律 `draggable: false`（全局 `nodesDraggable={false}`），
  「拖后吸附」那套逻辑一并收掉；卡面命中面改由节点自己的 `pointerEvents: "all"` 撑住（React Flow
  把「可选中 / 可拖 / 挂回调」当成 pointer-events 的开关，三者都关会把节点写成 `pointer-events: none`），
  并带 `nopan` 让在卡面上按下起手不带动画布平移。画布平移 / 滚轮缩放、节点内输入框、按钮、
  参数行改名 / 必填切换、端点拖线与点选删除全部保留；「对比」页签复用同一组件，同源生效。
