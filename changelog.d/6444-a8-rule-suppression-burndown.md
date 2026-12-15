## Changed

- **「全规则档」A 批收官：`react/rule-suppression` 20 处清零，零禁用**（挂账 17 → 16 条）。
  20 处全是 `oxlint-disable-next-line react/exhaustive-deps`，按三档处置：
  - **补进依赖（12 处）**：省略的都是稳定引用 —— `patch`（父级 `useCallback([id, setNodes])`）、
    `applyProduction`、`fetchDetail` / `updateStack`、`useState` setter、store 句柄、派生串
    `activeSeedKey`、测试收集数组。稳定引用写进依赖不改变触发时机。
  - **挂载时那份 ref（4 处）**：`useWorkshopTaskRecovery` / `useWorkshopDraftRestore` /
    `useCanvasHydration` / `useModelLibrary` 的一次性 effect —— 语义就是「用挂载那一刻的回调」，
    收进 `useRef` 初值比塞依赖更贴语义（塞进去会变成「回调换了就再跑」）。
  - **最新值 ref（5 处）**：`ModelTestView` ×2、`ReviewVerdictDialogButton`、`AdapterNav`、
    `graph-derivation`（`workflowId`）、`ShotReviewDialog` —— 触发点固定，被读的值逐渲染换引用。
- **顺带两个真修正**：`useDebouncedLoader` 的动态长度依赖数组（`[...deps]`）改成调用处拼的
  `depsKey: string`（依赖数组长度必须固定；重开条件写在调用点那一行上）；`GlobalStepLogPanel`
  的三条「重算触发器」作为快照参数交给 `listCachedTaskIds`（判据因此看得见它们参与计算）。
- **打开了一整块此前静默跳过的判据面**：去掉 suppression 后，同文件里被它顺带豁免的 React
  Compiler 规则开始报错 —— `GlobalStepLogPanel` 的 `setViewTaskId(activeTaskId)`
  （`react/set-state-in-effect`，本仓已清零的规则）改成渲染期「由 props 派生 state」的官方
  形态（同组件条件 setState ＋ 保留 `viewTaskId ?? activeTaskId` 的派生）。所以
  `rule-suppression` 清账不是删注释，是把之前看不见的判据面打开了。
- `react/rule-suppression` 同批登记进「已清零规则集」闸（`ZERO_RULES` 59 → 60 条）。
- A 批至此：**19 条规则全清（160 处）**，`max-classes-per-file` 6 份全清。
