## Changed

- **`pnpm doc:lines` 补 `--check` 判定档**（8047）：保留默认只读读数（恒退 0）的同时，
  新增软预算执行者 —— 已有过提醒线（>800 行）的规范正文不得继续增长，新增 / 未过线文档
  超过 1000 行即红；`--staged` 取暂存面，不带时按相对基线改动面 + 工作区判，三态
  0 绿 / 1 越线 / 2 没跑成。
- **接入执行者**：`.githooks/pre-commit` 的 D0 前置档加 `doc-lines.mjs --check --staged`
  （毫秒级，只读暂存面），`pnpm verify:changed` 新增 `doc-lines` 档（面 = `docs/standards/**`，
  按面跳过不冒充判过）；`.gate-executor-ledger.json` 的 `notGates` 摘掉 `doc-lines.mjs`。
- **文档同步**：`docs/standards/README.md` 的软预算/读数段改写为「读数 + `--check` 判定档」，
  13 章 §13.1 提交前清单、README / TESTING / DEV-QUERIES 的 `verify:changed` 档位说明同批更新。

## Added

- `tests/doc-lines.test.ts`：`--check` 判定档的边界（存量过线不得增长、新增 1000/1001 边界、
  暂存面 / 工作区 / 参数校验）与 `judgeBudget` 纯函数用例。
- `tests/verify-changed.test.ts`：`doc-lines` 档的触发面、按面跳过、干净退 0、越线退 1 用例。
