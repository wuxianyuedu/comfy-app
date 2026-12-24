## Added

- 新增生产可达性判据 `scripts/gates/check-production-reachability.mjs`（登记表
  `scripts/gates/.production-reachability-registry.json`，只读读数 `pnpm production:reachability`）：
  从 Next 入口 + CLI 入口沿 import 图 DFS，登记之外的「仅测试 / story 可达」生产模块即红
  （@pre-commit）；模板串动态 import 解析不了时退 2。当前 17 个模块已逐个登记理由。
- `module-graph.mjs` 的 `stripComments` 先摘行注释再摘块注释，避免 `src/**` 这类行注释里的
  `/*` 把后续真实 import 吞掉。
