## Changed

- **oxlint「全规则档」第三批：`react-doctor` 剩下的 55 条按逐字路径挂账，插件面开满（ISSUE #6444）**。判决面只判 `src/**`，按这个面重算：**55 条**在 `src` 里有存量（387 条「规则 × 文件」条目）⇒ 规则本体开给新代码，存量按**逐字路径**豁免在 `scripts/lib/oxlint-react-doctor-ledger.mjs`（新增文件不自动继承豁免，清一份删一行，做法与 T1 的 `no-unsafe-type-assertion` 块一致）；`no-async-event-handler-without-reentry-guard` 唯一那 1 处命中落在 `src` 之外 ⇒ 并入零命中批（375 条）。判据是判决口本身：落地后 `pnpm lint` 全仓 `--type-aware --deny-warnings` exit 0。
- **记账一个坑**：override 的 `files` 是 glob，本仓有 11 份文件在 `src/app/(main)/…` 下 —— 直接写原路径时整块 override 对这 11 份**静默无效**。写法要用**字符类** `src/app/[(]main[)]/…`（实测命中），而不是反斜杠转义：反斜杠会撞已清零的 `unicorn/prefer-string-raw`，`check-oxlint-zero-rules` 当场红。两档读数与正控写进台账 §4.4。
- **`anti-slop` 16 条判「不开」并写明理由**：它是预设随包自带的插件（不是没装），读数 5192 处里 `no-module-mocking` 892 处大量落在 `tests/**`（本仓大量 `vi.mock`）、`no-unknown-parameters` 949 处正对 tRPC / 边界层里 `unknown` 的既定用法 —— 开它等于改策略而不是清污，留给「安全边界策略」那类单子重新拍口径。
