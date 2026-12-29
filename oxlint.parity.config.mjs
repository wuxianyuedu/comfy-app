/**
 * oxlint **判决配置**（#2777 PR-B：判决主体切到 oxlint）。
 *
 * 只承载「eslint 侧原先生效、且 oxlint 有对应实现」的规则，按 eslint 的实际**文件类**
 * 分三档（TS 源码 / scripts 的 js 面 / 根级 *.config.js）；severity 已按台账
 * 「一律对齐到更严一侧」处理。未列出的规则不判 —— 全量预设评估尺仍在
 * `oxlint.config.ts`，两者用途不同，别合并。
 *
 * 生成口径：eslint --print-config 的 14 份读数并集（台账
 * `log/tools/eslint-oxlint-parity.md`），逐条映射到 oxlint 规则名。PR-B 起它是
 * `pnpm run lint` 的**唯一判定口**；#3157 起 eslint 侧整体退役（`eslint.config.js`
 * 与 `lint:policy` 一并删除），这里与 `oxlint.config.ts` 是唯一的判决面。
 *
 * 三条策略守卫也从 eslint 迁到了这里（#2777）：store selector 形态与 router 只许
 * `TRPCError` 经 `eslint-js/no-restricted-syntax`，UI/features 禁直连 `drizzle-orm`
 * 经 `eslint-js/no-restricted-imports`（后者见文件尾那条 override）。
 *
 * `plugins` 必须显式列全（#2777 收尾时补上）：缺省只开 `unicorn` / `typescript` /
 * `oxc` 三个，`react` / `nextjs` / `jsx_a11y` / `import` 的规则会**静默失效** ——
 * 配置里写着、`--rules` 里却不注册，`0 诊断` 于是变成一句空话。
 *
 * 另有 2 条改由 jsPlugin 承接（`eslint-plugin-react` 的 `no-deprecated`、
 * `@next/eslint-plugin-next` 的 `no-location-assign-relative-destination`）：这条退役路线
 * 让 oxlint 侧先具备等价判据，eslint 侧随后整份下线（`tests/oxlint-jsplugin-rules.test.ts`
 * 对拍正反样本）。`react-hooks/config` 与 `gating` 不迁（空转 + 全仓 +30s，见 TS 档注释）。
 *
 * 2026-11-04 起这里不再只装 eslint 侧规则：TS 档尾部的「预设 4.7.1 免费档」批把
 * `oxlint-config-awesomeness` 已启用、且全仓 0 命中的 171 条原生规则一并抬成判决项
 * （做法与证据见该批注释），用来把风格漂移挡在提交前，而不是等评测尺事后报。
 *
 * 为什么保留文件名里的 `parity`：它是台账号（`log/tools/eslint-oxlint-parity.md`）
 * 的锚，改名会把 29 处依赖点里的文档引用全部打散；语义已由本节头更新。
 */
import { readFileSync } from "node:fs";

import { defineConfig } from "oxlint";

/* store selector 名单与两条规则项的唯一出处（#6415 从本文件与 `oxlint.config.ts`
 * 各抄一份的形态拆出来 —— 两份都是同一条闸的输入，名单超过 900 行硬闸时唯一的
 * 出口是拆，见 `scripts/lib/store-selector-hooks.mjs` 文件头）。 */

/* 「全规则档」两批（ISSUE #6444）的规则清单：拆到独立模块的理由与逐条读数都在
 * 那里（本文件已顶 900 行硬闸，见 `scripts/lib/oxlint-full-ruleset-batch.mjs` 文件头）。 */

/* 「全规则档」有存量规则：规则本体与挂账名单同住一个模块，本文件只 spread 进来；口径见该模块头。 */
import { fullRulesetStockRules } from "./scripts/lib/oxlint-full-ruleset-stock.mjs";
import { parityOverridesA } from "./scripts/lib/oxlint-parity-overrides-a.mjs";
import { parityOverridesB } from "./scripts/lib/oxlint-parity-overrides-b.mjs";

/** react 的实际版本（去掉 `^` / `~` 前缀）。
 *
 * `eslint-plugin-react` 的 `no-deprecated` 靠 `settings.react.version` 判「这条 API 在这个
 * 版本是否已废弃」；oxlint 只接受**具体版本号**（写 `"detect"` 会报 invalid major version），
 * 所以这里直接读 `package.json` —— 升级 react 时配置无需手改，读数由
 * `tests/oxlint-jsplugin-rules.test.ts` 与 `package.json` 对拍。 */
const REACT_VERSION = parseReactVersion();

function parseReactVersion() {
  const match = /"react"\s*:\s*"[^\d]*(?<version>[\d.]+)"/.exec(
    readFileSync(new URL("package.json", import.meta.url), "utf8"),
  );
  if (match?.groups?.["version"] === undefined) {
    throw new Error("package.json 里读不到 react 版本");
  }
  return match.groups["version"];
}

const boundariesElements = [
  { type: "server", pattern: "src/server/**" },
  { type: "server", pattern: "src/lib/core/**" },
  { type: "server", pattern: "src/lib/db/**" },
  { type: "lib", pattern: "src/lib/**" },
  { type: "components", pattern: "src/components/**" },
  { type: "features", pattern: "src/features/**" },
];

export default defineConfig({
  /* 压不住任何诊断的 disable 指令必须报出来 —— 清完存量后缺这一格，新写的死豁免
   * 会无感回流（ISSUE #3438，#3403 收尾）。落在判决配置的 options 而非 CLI 旗标：
   * 所有拿这份 config 的调用（lint:oxlint / pre-push 复算 / 平台 / eslint-gate-canary.mjs）
   * 自动同口径，不必抄第二份命令。该键属于 oxlint 的 OxlintOptions，顶层直写运行时报
   * unknown field；CLI 旗标优先级更高，两边都写等于把唯一出处拆成两份。
   * warn 与 lint 的 --deny-warnings 同场 ⇒ 死豁免退 1、干净文件退 0；正控 / 负控由
   * eslint-gate-canary.mjs 在同一趟 oxlint 调用里守住。 */
  options: { reportUnusedDisableDirectives: "warn" },
  categories: {
    correctness: "off",
    suspicious: "off",
    perf: "off",
    style: "off",
    restriction: "off",
    nursery: "off",
    pedantic: "off",
  },
  /* 原生插件**只列本文件真正用到的**：多开的插件不产生诊断，但会让「开了什么」
   * 与规则面脱节。`react` 同时承接 `react-hooks/*` 的原生别名（rules-of-hooks /
   * exhaustive-deps 等；插件名写 `jsx-a11y`，规则前缀沿用仓内的 `jsx_a11y/` 别名）。 */
  plugins: ["import", "jsx-a11y", "nextjs", "oxc", "react", "typescript", "unicorn", "vitest"],
  jsPlugins: [
    { name: "boundaries", specifier: "eslint-plugin-boundaries" },
    { name: "eslint-js", specifier: "oxlint-plugin-eslint" },
    { name: "local", specifier: "./scripts/lib/oxlint-local-plugin.mjs" },
    { name: "nextjs-js", specifier: "@next/eslint-plugin-next" },
    { name: "react-doctor", specifier: "oxlint-plugin-react-doctor" },
    { name: "react-js", specifier: "eslint-plugin-react" },
    { name: "unused-imports", specifier: "eslint-plugin-unused-imports" },
  ],
  settings: {
    "boundaries/elements": boundariesElements,
    "import/resolver": { "eslint-import-resolver-oxc": {} },
    react: { version: REACT_VERSION },
  },
  /* ── T1 语义规则批（2026-11-04，口径见下方挂账块）────────────────────
   * 六条 T1 里开 5 条（`strict-void-return` 单独不开：981 处里 546 处是 TS 合法的
   * 「返回值函数传给 void 回调」形态，规则没有对应选项，属结构性噪声，见台账）。
   * 循环里的 await 改由本地规则 `local/sequential-await` 判：文件头声明
   * `sequential-await: <理由 ≥ 12 字>` 一次即可（不再用逐行禁用）；
   * 所有禁用指令由 `local/disable-directive-reason` 要求 `-- <理由 ≥ 12 字>`。
   * `typescript/require-await`（B3）已清完：754 处 / 188 份全部摘 `async` 或改 `Promise.resolve(...)`，
   * 同样不再有文件级豁免。
   * 其余存量按文件挂账在下面 3 个 override 块；这里只放「新代码必须遵守」的规则本体。
   * 依据与读数：`docs/audits/2026-11-04-oxlint-t1-burndown.md`（根目录探针，2026-11-04）。 */
  rules: {
    /* ── vitest 原生插件批（issue #3180，台账 §六）：低噪声、抓真问题那批 ──
     * `valid-expect` 必须配 `maxArgs: 2`：默认只认 1 参，会把 expect(a, b) 形态的
     * 合法双参断言成片误报（审计读数 555 处 / 137 份）。不开清单（方向反 / 误报 /
     * 噪声档）见台账 §六，这里不列。 */
    "vitest/valid-expect": ["error", { maxArgs: 2 }],
    "vitest/no-conditional-expect": "error",
    "vitest/no-conditional-tests": "error",
    "vitest/no-duplicate-hooks": "error",
    "vitest/no-focused-tests": "error",
    "vitest/no-identical-title": "error",
    "vitest/no-alias-methods": "error",
    "vitest/consistent-vitest-vi": "error",
    "vitest/valid-expect-in-promise": "error",
    "vitest/no-test-return-statement": "error",
    "vitest/require-awaited-expect-poll": "error",
    "vitest/no-mocks-import": "error",
    "vitest/no-interpolation-in-snapshots": "error",
    "vitest/no-import-node-test": "error",
    /* ── T2 结构规模类第一批（issue #3179）：max-params 先开 ──
     * `max: 5` 是实测档（2026-11-10 全仓探针：6 参 9 处 + 8 参 1 处全部清零，5 参
     * 34 处合规不动——后者集中在启动链关键脚本，签名改造风险大；收 4 是后续候选
     * 批次，见台账 §五）。complexity / max-depth / max-nested-calls 三条缓（阈值
     * 待拍，本批不开）。 */
    "eslint/max-params": ["error", { max: 5 }],
    "local/sequential-await": "error",
    "local/disable-directive-reason": "error",
    "no-use-before-define": ["error", { functions: false }],
    "eslint/prefer-named-capture-group": "error",
    "typescript/require-await": "error",
    "typescript/no-unsafe-type-assertion": "error",
    /* ── 「全规则档」有存量的 35 条（ISSUE #6455）──
     * 规则本体在这里（新代码必须遵守），存量按逐字文件路径挂账在 `overrides[]` 末档；
     * 两份数据同出 `scripts/lib/oxlint-full-ruleset-stock.mjs`，读数与批次见台账 §4.2 / §4.3。 */
    ...fullRulesetStockRules,
  },

  overrides: [...parityOverridesA, ...parityOverridesB],
});
