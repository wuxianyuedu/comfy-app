## Fixed

- **`pnpm ship` 阶段 0 接入 `verify:changed` 的可见入口**：此前 `pnpm verify:changed`
  是本地可信增量校验入口，但 `pnpm ship` 全链路既不调用也不提示，默认路径上开发者
  看不到它，只有 push 后在平台 CI 才拿到 tsc / oxlint / 受影响用例的反馈。现在阶段 0
  默认念一行提示（不强制跑，避免与 D0 预跑叠加），并新增可选旗标 **`pnpm ship --verify`**：
  显式给旗标才按原样命令跑 `scripts/devtools/verify-changed.mjs`，绿继续、红落 `1`、
  没跑起来（含退出码 2）落 `2` 停手；`--dry-run` 与依赖没就绪各念一句跳过。机制层在
  `scripts/ship/ship-preflight-verify.mjs`，只读 verify-changed.mjs 的退出码、不另立判定。
- **ship Skill 的「本地全套」段补上 `verify:changed` 定位**：明确它是本地可信增量
  （format / docs / doc-table / lint / typecheck / 受影响用例），**不能替代平台全套**；
  并校正「只跑 D0 不等于 tsc / lint / 用例过了」的出口指引，给出手动 `pnpm verify:changed`、
  `pnpm ship --verify`、`COMFY_HEAVY_GATES=1 pnpm ship …` 与 `pnpm check:premerge --full` 的适用场景。
- **阶段 0 的接线拆进机制层**：D0 预跑的解析 / 执行接线搬进
  `scripts/ship/ship-preflight-d0.mjs` 的 `runD0PreRunStage`，`ship-preflight.mjs`
  只留调用（否则触碰已超推荐规模的预检文件会被文件长度棘轮拦下，拆后收到 513 行）；
  verify:changed 的接线同形放在 `ship-preflight-verify.mjs`。
- 同步文档与台账：`docs/standards/13-提交与-code-review.md`（§13.5.25 / §13.6）、
  `scripts/ship/ship.mjs` 文件头用法、`scripts/ship/ship-args.mjs` 旗标说明、
  `scripts/gates/.gate-executor-ledger.json` 的 notGates 条目；用例见
  `tests/ship-preflight-verify.test.ts`。运行时迁移账的 `after.totalLines` 与按域
  待迁移清单随本次 `ship.mjs` 行数变化刷新（`scripts/lib/runtime-migration-metrics.json`
  与 `scripts/lib/runtime-migration-plan.md`）。
