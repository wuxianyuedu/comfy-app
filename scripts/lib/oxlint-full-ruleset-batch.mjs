/**
 * ── oxlint「全规则档」免费档批（唯一出处，ISSUE #6444）────────────────────
 *
 * 从 `oxlint.parity.config.mjs` 抽出来：那份配置已顶到基础设施层 900 行硬闸
 * （§12.6 R5 / §12.13），而「全规则档」这一批本身就是**纯数据 + 一段读数**，
 * 与配置的机制部分（三档 files 划分、策略守卫、存量挂账）互不相干 —— 拆法按职责，
 * 跟 `scripts/lib/store-selector-hooks.mjs`（#6415）同一条出口。
 *
 * ## 这批是什么
 *
 * 预设 `oxlint-config-awesomeness` 里「开着 + 本仓挂得上该插件 + 判决面此前没开」的
 * 规则共 **45 条**。其中下面这 **10 条全仓 0 命中**，抬成判决项的成本是 0；收益是
 * 这些形态的漂移从下一笔提交起就被拦。判据不是探针自报，是**判决口本身**：
 * 抬上去之后 `pnpm lint`（全仓 `--type-aware`）exit 0（2026-12-10 实测，50s）。
 *
 * 另外 35 条**有存量**（合计 8956 处 / 2034 份：`typescript/no-non-null-assertion` 1721、
 * `typescript/no-unnecessary-condition` 1484、`no-console` 1178、
 * `react/function-component-definition` 1097、`unicorn/filename-case` 682 …）已随 ISSUE #6455 一并
 * 抬成判决项，存量按逐字路径挂账在 `./oxlint-full-ruleset-stock.mjs`（清账分批见
 * `docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.3）—— 本模块只管那 10 条 0 命中的。
 *
 * 预设里另有 466 条属本仓**未安装**的外部 jsPlugin（`react-doctor` 一族 431 条等），
 * 引用即 `Plugin '…' not found`（#3488 同一形态），不在本批范围。
 *
 * ## 两处刻意的写法
 *
 * · **值照抄预设**（含选项），只把 severity 抬到 error —— 与
 *   `scripts/gates/check-oxlint-zero-rules.mjs` 对「预设已有条目」的抬档口径一致；
 * · `no-void` 带 `{ allowAsStatement: true }`：语句位的 `void foo();` 本来就合法
 *   （T1 #2776 的清零口径），照抄预设也就照抄了这条选项。
 *
 * §18.4 三选一：本模块是第三类（纯数据、零 Node 内建 import、零依赖），
 * 由 `.mjs` 配置在构建期静态 import，不带 `server-only`。
 */

/**
 * 「全规则档」里今天 0 命中的那 10 条（ISSUE #6444）。
 *
 * 类型直接钉成 oxlint 自己的 `DummyRuleMap`：不注解的话对象字面量会被 widen 成 `string`，
 * 在 `oxlint.parity.config.mjs` 的 `rules:` 处报 TS2322（脚本档 tsc 棘轮零容忍新增）。
 *
 * @type {import("oxlint").DummyRuleMap}
 */
export const fullRulesetFreeTier = {
  /* eslint 核心（6 条） */
  eqeqeq: "error",
  "no-throw-literal": "error",
  /* 语句位的 `void foo();` 本来就合法（T1 #2776 的清零口径） */
  "no-void": ["error", { allowAsStatement: true }],
  "prefer-promise-reject-errors": "error",
  "prefer-template": "error",
  "unicode-bom": "error",
  /* typescript（2 条） */
  "typescript/consistent-type-definitions": ["error", "type"],
  "typescript/no-import-type-side-effects": "error",
  /* unicorn（2 条） */
  "unicorn/prefer-node-protocol": "error",
  "unicorn/prefer-number-properties": "error",
};
