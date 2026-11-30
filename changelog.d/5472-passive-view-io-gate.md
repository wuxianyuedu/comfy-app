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
  硬闸（无基线、无 `--update`），跑在 `.githooks/pre-commit` 的 D0 档；结构性认下的站点
  （`EXEMPT_SITES`）逐条写明理由，认的是「哪一份文件的哪个组件调了哪个钩子」而不是
  「这份文件免检」。注册表
  `scripts/base-check/declared-hook-steps.mjs` 同批登记；自测 `tests/passive-view-io-gate.test.ts`
  （正控 / 负控 / `--report` / 钩子与注册表接线）。
  边界明写在案：绕过形态一定存在（认哪些形状是白名单，不是「有没有取数」），
  不判 prop 该不该存在，不判宿主页（`src/app/**`）的取数。
  文档：`docs/standards/17-UI与逻辑分离.md` §17.3.1、`16-shadcn-ui与表单校验.md`
  「提示级组件自己取数」那一段与 `AGENTS.md` 硬规则 33。
