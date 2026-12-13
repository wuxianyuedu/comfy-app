## Changed

- **拆文件第五刀：`CustomNodesSettings/hooks/use-custom-nodes-settings.ts` 851 → 三份 + 入口**。
  - `custom-nodes-stream-guards.ts`（147 行）：两条流的形状守卫（`isSettingsStreamEvent` /
    `isParseStreamEvent`）与 blob 解析（`isSettingsResp` / `parseSettingsBlob`）。
  - `custom-nodes-stream.ts`（209 行）：两条流的读取器（`consumeSettingsStream` /
    `consumeParseStream`），含 `ParseStreamSinks` 契约与一行事件的应用 `applyParseEvent`。
  - `custom-nodes-blocks.ts`（63 行）：`ParentBlock` 契约 + 按父目录分组 `deriveParentBlocks` +
    跨父合计 `deriveTotals`。
  - `use-custom-nodes-settings.ts`（484 行）：只剩 hook 本体；`ParentBlock` 与
    `consumeParseStream` 原样转出。

## Fixed

- **`consumeParseStream` 的中止判断收进 `abortNow()`**：同一个 `signal.aborted` 在一条函数体里
  被读三次，类型感知的 `no-unnecessary-condition` 会按「上一次已经把它判掉」收窄成恒假 ——
  收进函数既让判据看得见，也让「中止 ⇒ 关流并答 true」只在一处表达。
- **`no-unnecessary-condition` 9 处清零**（本笔单次最大）：`manifest.nodes ?? {}` 改直接读
  （`ManifestResp` 里是必有字段）；`finalizeParse` 的 `!signal.aborted` 经 `aborted()` 读一次。
- `parseSettingsBlob` 的三处 `??` 保留（外部进程写的 JSON，旧版本可能缺键），逐行禁用 + 理由。
- `console_` / `setError_` 改名 `consoleBox` / `setSaveError`（`no-underscore-dangle`）。
