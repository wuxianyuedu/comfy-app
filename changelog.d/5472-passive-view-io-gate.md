## Added

- **`check-passive-view-io.cjs`：视图层「组件体自己取数」的硬闸**（ISSUE #5472，
  规范 17 §17.3.1）。众视图共用的**提示级组件**（徽标 / 图标 / 小标签）被几十处调用，
  一旦它内部去问服务端，所有**不挂 `TRPCProvider`** 的用例会整片**抛** —— #5452 的现场是
  `DataLocationBadge` 里调了一次 `useTRPC()`，`5 failed | 388 passed`、50 条挂在
  `useTRPC() can only be used inside of a <TRPCProvider>` 上，而那时的兜底只有一条行为用例
  （「没有 Provider 也能渲染」），形状约束只写在散文里。
  判据扫 `src/components/**` 的 `"use client"` 文件，**组件体自己**出现
  `useTRPC()` / `useQuery(` / `use<X>Format()` 一族 / 裸 `fetch(` 即阻断；
  `check-ui-logic-separation` 的 S1/S3 判的是「视图文件里出现取数」，判不到这一格。
  硬闸（无基线、无 `--update`），跑在 `.githooks/pre-commit` 的 D0 档；`EXEMPT_SITES`
  这条出口留着但本期**为空**（取数已搬到宿主容器）；登记时认的是「哪一份文件的哪个组件调了
  哪个钩子」，不是「这份文件免检」。注册表
  `scripts/base-check/declared-hook-steps.mjs` 同批登记；自测 `tests/passive-view-io-gate.test.ts`
  （正控 / 负控 / `--report` / 钩子与注册表接线）。
  边界明写在案：绕过形态一定存在（认哪些形状是白名单，不是「有没有取数」），
  不判 prop 该不该存在，不判宿主页（`src/app/**`）的取数。
  **同批清掉存量那 1 处**：`DataLocationOverview` 在组件体里调 `useRuntimeFormat()`，
  硬闸上线即判红。修法是把取数搬到宿主容器
  `app/(main)/settings/components/DataLocationSection`（判据不扫 `src/app/**`），
  总表降为纯展示件、收 `format?: DataLocationRunFormat`；行为侧回归补在
  `DataLocationSection.test.tsx`（分发形态下项目代码库那一类整类不出现 —— 负控：不传
  prop 时该用例当场红）。
  文档：`docs/standards/17-UI与逻辑分离.md` §17.3.1、`16-shadcn-ui与表单校验.md`
  「提示级组件自己取数」那一段与 `AGENTS.md` 硬规则 33。
