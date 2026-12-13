## Fixed

- **`tests/ship-ga-logs-on-demand.test.ts` 的未命名捕获组让「ESLint 零警告」格常红（#6528）**：
  该用例用 `shipSrc.matchAll(/env\.push\(`(GA_LOG_[A-Z_]+)=/gu)` 数派发侧送了哪几枚
  `GA_LOG_*`，捕获组没有名字 ⇒ `eslint(prefer-named-capture-group)` 命中，
  `pnpm run lint`（`--deny-warnings`）退 1，PR 档的「ESLint 零警告」格整格红。
  修法：捕获组改成具名 `(?<name>GA_LOG_[A-Z_]+)`，取值走 `m.groups?.name`，
  判据（送出的名字集合与 `ci-ga-logs-on-demand.mjs` 消费面对齐）一字未动。
