## Added

- 运行时性能采集器（#5195）：dev 下常驻收集 LoAF 长动画帧（含 script vs
  style+layout 拆分与来源脚本）、longtask、慢交互（event timing）、慢资源与堆，
  按批落 `log/current/perf/runtime.jsonl`；`pnpm perf:report` 汇总成「哪里慢」
  排行（`--all` 看历史运行、`--json` 机器可读）。生产默认关闭，显式
  `NEXT_PUBLIC_PERF_COLLECT=1` + `COMFYAPP_PERF_COLLECT=1` 才开。零新依赖
  （原生 PerformanceObserver，宿主是 Chromium）。写端点 `/api/perf/collect`
  过同源闸、有界（单批 ≤200 条、每行 ≤4KB）。

## Changed

- 采集器增强：event timing 阈值降到 16ms 并记录全部交互（INP 原料），报告新增
  **INP**（每交互取最大事件时长 → P98，web-vitals 近似）与 **LoAF 分位**（p50/p95）；
  队列过半提前发送，长交互密集窗口不丢旧读数。
