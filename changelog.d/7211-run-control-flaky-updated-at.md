## Fixed

- `run-control.test.ts`：preserveProgress 结构等价断言剔除 `updatedAt`（两路各自取 `new Date()` 的毫秒差让 GA 首跑概率性红，同一树重跑全绿的不稳定用例），时间刷新改为单独断言 `Date.parse` 非 NaN。
