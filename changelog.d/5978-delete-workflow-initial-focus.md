## Fixed

- `ConfirmDialog` 新增 `initialFocus?: "confirm" | "cancel"`（缺省仍为 `"confirm"`，普通确认弹窗照旧，Enter 立即可用）。删除工作流这类危险且不可撤销的确认此前把初始焦点直接落在 `danger-solid` 的「确认删除」上，连删多条时一次误按 Enter 就直接永久删除；`DeleteWorkflowModal` 现传 `initialFocus="cancel"`，初始焦点落在「取消」，确认钮仍可 Tab 过去按、`focus-visible` 环不变（#5978）。
