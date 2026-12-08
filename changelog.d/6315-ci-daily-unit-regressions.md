## Fixed

- GA 每日档「单元测试」6 条真失败全部修复：`executor-host` 夹具补齐 `task.sortOrder` 与 `generationControl` 两张表（领取路径已读到它们）、`builtin-model-tags.server.test.ts` 去掉越界的 `~/server/better-auth` mock、`HomePage` 空态不再手写 `mx-auto/max-w-*` 宽度（统一走 `DocumentFrame width="narrow"`）、从 UI 基元消费清单摘掉随 ModelCard 退役而失效的 `card` 登记、`win-job` 的 Rust 句柄 pin 容忍 rustfmt 换行。覆盖率阈值红与 #6307 同族（未改文件也一起掉），按负载假红处理，不靠刷指标换绿（#6315）。
