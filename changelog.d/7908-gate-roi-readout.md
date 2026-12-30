## Added

- **`pnpm gates:roi`（`scripts/gates/gate-roi.mjs`）—— 门禁 ROI 盘点的只读读数入口**：把每条常驻判据的四栏摆成一张表
  （自己多少行 / 拖着多少行用例 / 本机中位耗时 / 近 90 天维护热度），按「维护热度低 + 自己重」排成
  **待逐条读代码的候选顺序**。它**不判该留该删**（那是收益判断，机器读数只摆表）——
  在册 ≠ 出勤，出勤 ≠ 有收益；没有耗时账本时那一栏是空的、不折成 0；`churn` 取不到记 `null` 而不折成 0。
  口径与四条边界写进规范 §13.5.46，用例 `tests/gate-roi.test.ts`。
- 台账 `.gate-executor-ledger.json` 的 `notGates` 加一条 `gate-roi.mjs`（**读数器不是判据**，同
  `gates-which.mjs` / `e2e-which.mjs` 这一族）；`tools/toolbox` 目录加「测试与取证」组的一行。
- 规范 §13.5.46 补「**新增一条常驻门禁的准入**」五条：先问「能不能只是一条用例」、
  写一句退出条件（没写的不接进钩子）、先算档位预算、登记面三处同批、过期就该退役别只降档。

## Removed

- `package.json` 删掉两条**零消费者**命令：`preview`（与 `start` 同源、全仓零引用）与
  `theme:selection:report`（`theme:selection --report` 那条读数口，全仓零引用 —— 盘点时改用
  `node scripts/gates/selection-tone-uses.cjs --report`）。同一次提交里不删别的命令：
  `ui:primitives:report` / `theme:brand-soft:report` / `design:audit:json` 等仍在文档与用例里被点名。

## Fixed

- `gate-roi.mjs` 读 git 路径的那次 `git log --name-only` 带 `-c core.quotePath=false`：本仓 20+ 份
  中文名规范文档在默认 `core.quotePath=true` 下会被转义成 `"docs/.../15-\351\231\204\345\275\225.md"`，
  与盘上真路径对不上 ⇒ 维护热度那一栏对它们恒数成 0（平台 CI 的
  `tests/git-path-quoting.test.ts` 静态判据抓到的）。
