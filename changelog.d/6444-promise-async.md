## Changed

- **「全规则档」B 批：`typescript/promise-function-async` 整件清零**（117 处 / 80 份）。
  `--fix` 补 113 处 `async`；三个 `layout.tsx` 与 `ErrorBoundary.render` 显式收窄返回类型
  （`ReactNode` 在 React 19 含 `Promise<ReactNode>` 一支，补 `async` 会改变组件契约）。
- `comfy-queue-store` 的 `refreshComfyQueue` 改成箭头形态：并发调用必须返回**同一个** Promise
  对象（用例按身份断言），`async` 会另包一层把它断掉；箭头形态也不在该规则的检查面内。
- 挂账名单删 `promise-function-async.mjs`，`LEDGERED_RULES` 15 → 14，`ZERO_RULES` 补登一条，
  台账摘掉该数据件登记。

## Fixed

- `model-cascade-wiring.test.ts` / `workflow-canvas-io-isolation-guard.test.ts`：拆件后仍只读入口那份，
  改为读「角色卡一族」/「参数映射一族」（master 上就红的形状判据漏项）。
