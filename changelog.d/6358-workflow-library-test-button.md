## Added

- **工作流库详情新增「测试」按钮**（#6358）：选中某条工作流后点它，会切到「测试模型」
  页并预选这条工作流（候选取值 `wf::<id>`）、按它声明的模式摆放，参数确认后点「生成」
  即可真实试跑。跳不过去时按钮不置灰，而是在测试页顶部给出**具体原因**（逐条对应三条
  判据：没挂模型标签 / 未完成工坊封装 / 候选里没有它），因为诉求要的正是那句说明。

  链路走的是既有的两条通道：工作流库 → 测试模型是一次性 `model-test-open` 请求
  （`src/lib/workflow/model-test-open.ts`，与 #5713 反方向的 `workflow-library-open`
  同形），预选复用的是历史页「重试」的预填通道（`applyReprintPrefill`）—— 不为这一个
  按钮另造一套跳转 / 选中机制。

## Fixed

- **`use-model-test.ts` 的 `removeReferenceImage` 不再把 `void` 当返回值交出去**（#6358
  本 PR 的 CI 现场）：`(index) => referenceGroup.remove(index)` 是箭头简写，而 `remove`
  的签名是 `(index: number) => void` —— 正是已清零的
  `typescript(no-confusing-void-expression)` 判的那一形，平台 `重档静态判据` 因此红在
  `已清零 oxlint 规则集`（同一条约束跑了两档：暂存面快检 + 41 条全仓）。

  修法不是只把箭头改成块体（那只消规则，却把 `useModelTest` 顶过 400 行、撞上
  `check-function-length` 硬闸）：`remove` 在 `useReferenceImageGroup` 里本就是 deps 为
  空的 `useCallback`、引用恒稳定，外层那层包装纯属冗余 —— 直接取那一枚，规则与函数长度
  两条判据同时落地，还净减 2 行。不抬基线、不加禁用、不动 `ZERO_RULES`。

  读数：`node scripts/gates/check-oxlint-zero-rules.mjs` 退 0（3728 份文件 0 命中）、
  `check-function-length.cjs` 退 0、`pnpm run lint:oxlint` 0 warnings / 0 errors、
  `tsc --noEmit` 0 错、`src/components/workshop` 83 文件 537 条全绿。
