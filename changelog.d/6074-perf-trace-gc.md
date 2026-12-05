## Fixed

- `pnpm perf:trace` 新增 `--gc`：读数前经 CDP `HeapProfiler.collectGarbage` 强制回收，摘要附带 GC 后的 `JSEventListeners` / `JSHeapUsedSize` / `Nodes`。
- 性能取证指南与运行时采集器指南补读数口径：`JSEventListeners` 爬升不等于泄漏；必须 GC 后多轮对比，连续 3 轮走平才叫没泄漏（#5195 / #6074 实测）。
- `perf-trace` 用例覆盖 `--gc` 解析、usage 口径与 `memorySummary` 映射。
