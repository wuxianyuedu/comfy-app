## Added

- **开发状态只读总览入口 `pnpm work:status`**（`scripts/work-status/work-status.mjs`）：一屏给出六格 —— 我领取中的单（`处理人:<短名>`）、待处理高优（`P0` / `P1`）、CI 红单（`提单人:ci-*`）、开放 PR 及各自 CI 原值、可清理分支（`branchLandingRows`）、本检出实例（`runningAppInstances`）。四格数据全是既有执行者的原值转述，自己不判红、不排序、不写平台；恒退 0，未知旗标 / 用法错退 2；登记在 `scripts/gates/.gate-executor-ledger.json` 的 `notGates`。三态纪律与 `dev:next` 同口径：某格没读到点名「没读到」并带原因，绝不折成「0 条」；`--offline` 是显式跳过（与「没读到」分得开）；实例探测抛错落「没量到」而不是「未发现」。
- 同入口的 `--json`（机器读）、`--offline`（不联网）、`--limit N`（每格条数）、`--help`。取数窗口**有界**：分支落地只翻 5 页 PR 清单（全量翻本仓 47 页 / 4646 条约 25s），没取满时窗口外的分支落 `no-pull-in-window`（「没取到」）并另念一行说明；开放工单翻到平台说没有下一页为止，上限 5 页。配 `docs/guides/work-status.md` 与 `tests/work-status.test.ts`（23 条）。

## Changed

- **`pnpm dev:next` 明确「CNB Issue 是唯一可执行待办源」**：屏上把开放工单排到最前并标「唯一可执行待办源」，其余三组（需求状态 / 生产级缺口 / 路线阶段）改标「背景口径」—— 它们说的是验收标准与来龙去脉，不是勾选台账；`--help` 同步。不新增判定、不改取数（`tests/dev-next.test.ts` 照旧全绿）。
- 实现分两份（职责切分，不是行数凑数）：`scripts/work-status/work-status-core.mjs` 管取数与三态归并，`scripts/work-status/work-status.mjs` 管渲染 / 参数 / 退码并原样转出纯函数；两份都在 `scripts/gates/.gate-executor-ledger.json` 的 `notGates` 里登记。
