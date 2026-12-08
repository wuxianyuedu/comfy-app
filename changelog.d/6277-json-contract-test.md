## Added

- **`--json` 入口 stdout 纯度契约（#6277）**：新增 `tests/tool-json-contract.test.ts`，对 `license:check` / `design:audit:json` / `inspect:runtime` / `env:preflight` 真起 `pnpm --silent … --json`，断言 stdout 只含一份可解析 JSON、不含 `>>>` 回显；已进固定结构清单，每次提交都跑。同批修掉 `inspect:runtime --json` 的 `>>> netstat` 回显（与 #6272 的 doctor/license 同因）。
