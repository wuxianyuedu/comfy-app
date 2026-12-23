## Changed

- 规范 19 §19.2 第 6 条补「失败回调的参数名」口径：三条已清零规则（`unicorn/catch-error-name` / `no-shadow` / `no-underscore-dangle`，均在 `check-oxlint-zero-rules.mjs` 的 ZERO_RULES 探针面）在「外层解构出 `error` 的落点写 `.then` 拒绝回调」时互咬，唯一能过的形状是参数 `error_` + 返回对象另起不带下划线的字段名（`(error_: unknown) => ({ ok: false as const, reason: error_ })`，调用点读 `outcome.reason`；标本 `src/components/workshop/hooks/use-review-run.ts`）。明确不放开规则——给 `catch-error-name` 配 `allow` 词表或放行 `no-shadow` 会破坏「已清零规则只登记规则名、不给按调用点形状豁免」的契约，放宽须另立决策签字；本批只记口径，零判据改动、零豁免增加。
