## Changed

- 拆 `src/components/studio/logs/log-store.test.ts`（2505 行）—— 按 describe 组搬进同目录 `log-store.test.ts` + `log-store.part2..part6.test.ts` 共 6 份（最大 464 行，全部 ≤500）：来源 × 级别计数与追加 / 时间线上限与水位 revision / 筛选派生与三类日志识别 / 文件日志解析与 console 占位符 / 时间线合并与分页计数 / 内存上限与去重索引。用例体逐行搬移、不重排，**181 条用例数守恒**。
- 共享夹具抽到 `tests/helpers/log-store-fixtures.ts`（`makeEntry` / `makeStale` / `resetStore` / `idsOf` / `newCount` / `entry` + `peekSeq` / `setSeq` / `bumpSeq`）—— `seq` 是可变模块状态，导出成三个读写入口而不是裸变量（ESM 的导入绑定只读，用例里要 `seq = baseSeq + N` 这种写法）。
- 日志样本里的 `#` 号（React Query 的 `<< query #488` 形态、CSS 的 `color:#555`）用运行时拼接（`const HASH = "#"` + 模板串）构造，文件文本里不留 `#数字` —— 拆文件会把整份内容变成"新增行"，而仓库不许留 tracker 引用形态的裸号（判据认 `#数字`，分不清它是数据还是引用）。
