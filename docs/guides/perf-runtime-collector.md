# 运行时性能采集（自动发现「哪里慢」）

> 对应 ISSUE #5195（性能优化）的收官工具：前面几轮把静态面（memo 击穿 / O(n²) /
> 轮询门控 / 序列化 / 切页签）扫净并修完之后，剩下的慢点只能**在真实使用中**才
> 暴露。这套采集器在应用里常驻收集性能读数，`pnpm perf:report` 汇总成「哪里慢」。

## 一句话

dev 下应用**自动采集**（无需操作）；到 `pnpm perf:report` 看排行。

```bash
pnpm perf:report          # 本次运行的长动画帧 / 慢交互 / 慢资源 / 长任务 / 堆
pnpm perf:report --all    # 连同历史运行（log/runs/*/perf/）
pnpm perf:report --json   # 机器可读
pnpm perf:report --clear  # 清掉本次采集文件
```

## 采什么、为什么是这些

| 通道                           | 读数                                                                        | 为什么值得看                                                                            |
| ------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| LoAF（`long-animation-frame`） | 每帧 duration / blocking / **script vs style+layout 拆分** / 来源脚本 URL   | 已实测出「长帧里 script 只占 ~10%、其余是样式/布局/绘制」这一类归因——直接决定优化往哪打 |
| longtask                       | 长任务条数与按视图聚合                                                      | 定位「哪个页面/视图在制造长任务」                                                       |
| event timing                   | 慢交互（>100ms 的 click/keydown…）+ 全部 ≥16ms 交互（INP 原料，报告算 P98） | 对应「切换页签、界面操作很容易掉帧」的手感；INP 是交互延迟的核心指标                    |
| resource                       | 慢资源（>500ms）                                                            | 后端/接口层慢点                                                                         |
| heap                           | 首末 usedJSHeapSize                                                         | 疑似泄漏的信号（配合长跑对比）；**不是直接判据**：需强制 GC 后多轮走平，见下方          |

零新依赖：宿主是 Chromium（桌面壳 WebView2 / dev 浏览器），上面都是原生
`PerformanceObserver`。`pnpm perf:trace`（一次性深度 trace）仍是按需取证的入口，
两者分工：**采集器负责「日常自动攒」，trace 负责「点名深挖」**。

## 内存 / 监听器读数（#6074）

`Performance.getMetrics` 的 `JSEventListeners` / `Nodes` / `JSHeapUsedSize` 反映的是
**当前堆里还活着的对象**；V8 不保证已 `removeEventListener` 的监听器立刻回收。直接拿
爬升当泄漏会写出错误结论：

- 取证前先 `HeapProfiler.collectGarbage`（`pnpm perf:trace --gc` 已内置）；
- 至少做「多轮 + 每轮 GC」的稳定性判据 —— 连续 3 轮 GC 后读数都走平，才叫没泄漏；
- 同一段切换来回实测：不 GC 每轮 +1855，GC 后走平（#5195 / #6074）。

## 数据落在哪

- 采集器：`src/lib/perf/runtime-collector.ts`（dev 默认开；生产默认关，
  需要显式 `NEXT_PUBLIC_PERF_COLLECT=1` + `COMFYAPP_PERF_COLLECT=1` 才开；
  两枚都在 `src/env.js` 有 schema、在 `.env.example` 有声明行）。
- 落点：`log/current/perf/runtime.jsonl`（每次启动的运行目录随整包归档进
  `log/runs/<日期>/perf/`，`--all` 能看历史）。
- 写端点：`/api/perf/collect`（同源闸 + 单批 ≤200 条 + 每行 ≤4KB 的边界）。
- 汇总：`scripts/devtools/perf-report.mjs`（`summarizeRecords` 纯函数、有单测）；报告含
  LoAF 分位（p50/p95）与 **INP**（每次交互取最大事件时长后的 P98，web-vitals 近似口径）。

## 边界

- 采集是**旁路**：任何失败只少一条读数，不影响界面；有界队列（最多 400 条
  待发）不会给页面加负担。
- 不把遥测当生产默认：桌包用户不受影响，除非显式开开关。
- 容器/无头环境的读数不代表桌面端 GPU 合成手感——那些仍要走真机
  `chrome://tracing`/`pnpm perf:trace`。

## 服务端慢查询（#5389）

浏览器侧读数之外，服务端 SQLite 查询也会自动计时：超过阈值的 query 记一条到
`log/current/perf/db-slow-<时刻>.jsonl`（按次命名，随 `current/` 一起归档），
`pnpm perf:report` 汇总出「慢查询 Top」（SQL 截断 + 耗时 + 调用点）。

- 开关：**dev 默认开、生产默认关**，生产需显式 `COMFYAPP_DB_SLOW_QUERY=1`；
  `COMFYAPP_DB_SLOW_QUERY=0` 强制关。不上遥测，只落本地日志。
- 阈值：默认 100ms（`COMFYAPP_DB_SLOW_QUERY_MS` 可改）。只记截断后的 SQL
  （最多 500 字符）、耗时与调用点，**不记绑定参数**（避免把 prompt / PII 写进日志）。
- 旁路：写盘失败静默跳过；关闭时零逐查询开销。阈值解析 / 开关 / SQL 截断 /
  调用点归因都是纯函数（`src/lib/perf/slow-query.ts`），有单测。
